import {DatabaseSync,type StatementSync} from 'node:sqlite'
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto'
import {mkdtemp,rm,chmod} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setImmediate as yieldNow} from 'node:timers/promises'
import {newCompareCounts,type CompareCounts,type CompareKind,type CompareFilter,type ComparePage,type CompareDetail} from '../../shared/data-compare'
import type {StoredCompareRecord,SyncDifference} from './sync-record'
import {requireActive} from '../migration/endpoint'

export interface CompareRecord{key:unknown;keyBytes?:Buffer;value:Record<string,unknown>;valueBytes?:Buffer;rawBson?:string}
type Payload=StoredCompareRecord
const encode=(value:unknown)=>Buffer.from(JSON.stringify(value))
const preview=(value:unknown,limit:number)=>{
 const text=JSON.stringify(value,null,2)
 return {text:text.length<=limit?text:text.slice(0,limit),truncated:text.length>limit}
}
const diffKind=(kind:CompareKind)=>kind==='source-only'?'sourceOnly':kind==='target-only'?'targetOnly':'changed'
export class CompareLedger{
 private key=randomBytes(32)
 private fingerprintKey=randomBytes(32)
 private readonly db:DatabaseSync
 private readonly findHash:StatementSync
 private readonly insertRow:StatementSync
 private readonly insertDiff:StatementSync
 private readonly sourceBatch:StatementSync
 private tx=false
 private count=0
 private bytes=0
 private disposed=false
 readonly counts:CompareCounts=newCompareCounts()
 private constructor(private folder:string){
  this.db=new DatabaseSync(join(folder,'compare.sqlite'))
  // Disposable index. All row/key content is authenticated encrypted with
  // a fresh in-memory job key; fingerprints are keyed, never plain hashes.
  // The result cannot be recovered after process exit (ephemeral keys).
  // An in-memory rollback journal and no fsync apply ONLY to this scratch index.
  this.db.exec('PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-8192; CREATE TABLE rows(side INTEGER NOT NULL,key TEXT NOT NULL,hash TEXT NOT NULL,key_preview BLOB NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(side,key)) WITHOUT ROWID; CREATE TABLE differences(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,key TEXT NOT NULL UNIQUE); CREATE INDEX differences_kind ON differences(kind,id)')
  this.findHash=this.db.prepare('SELECT hash FROM rows WHERE side=? AND key=?')
  this.insertRow=this.db.prepare('INSERT INTO rows VALUES (?,?,?,?,?)')
  this.insertDiff=this.db.prepare('INSERT INTO differences(kind,key) VALUES (?,?)')
  this.sourceBatch=this.db.prepare('SELECT a.key,EXISTS (SELECT 1 FROM rows b WHERE b.side=1 AND b.key=a.key) AS matched FROM rows a WHERE a.side=0 AND a.key>? ORDER BY a.key LIMIT 500')
 }
 static async create(){
  const folder=await mkdtemp(join(tmpdir(),'dbex-compare-'))
  try{if(process.platform!=='win32')await chmod(folder,0o700);return new CompareLedger(folder)}catch(e){await rm(folder,{recursive:true,force:true});throw e}
 }
 private digest(domain:string,bytes:Buffer){return createHmac('sha256',this.fingerprintKey).update(domain).update(bytes).digest('hex')}
 private seal(value:unknown){
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,nonce)
  const encrypted=Buffer.concat([cipher.update(encode(value)),cipher.final()])
  return Buffer.concat([nonce,cipher.getAuthTag(),encrypted])
 }
 private open<T>(value:Uint8Array):T{
  const buffer=Buffer.from(value),decipher=createDecipheriv('aes-256-gcm',this.key,buffer.subarray(0,12))
  decipher.setAuthTag(buffer.subarray(12,28))
  return JSON.parse(Buffer.concat([decipher.update(buffer.subarray(28)),decipher.final()]).toString('utf8'))
 }
 private begin(){if(!this.tx){this.db.exec('BEGIN');this.tx=true}}
 private flush(){if(this.tx){this.db.exec('COMMIT');this.tx=false};this.count=0;this.bytes=0}
 private addDiff(key:string,kind:CompareKind){
  this.insertDiff.run(kind,key);this.counts[diffKind(kind)]++
 }
 async add(side:0|1,record:CompareRecord,signal:AbortSignal,scanDuplicate=false){
  requireActive(signal)
  const valueBytes=record.valueBytes||encode(record.value)
  const key=this.digest('key:',record.keyBytes||encode(record.key)),hash=this.digest('value:',valueBytes)
  const prior=this.findHash.get(side,key)
  if(prior){
   if(scanDuplicate&&prior.hash===hash)return {accepted:false,bytes:0}
   throw Error('DATA_COMPARE: 比较键重复或扫描过程中数据发生变化')
  }
  const payload=this.seal({key:record.key,value:record.value,...(record.rawBson?{rawBson:record.rawBson}:{})}),keyPreview=this.seal((()=>{const p=preview(record.key,512);return p.text+(p.truncated?"…":"")})())
  this.begin()
  this.insertRow.run(side,key,hash,keyPreview,payload)
  if(side===1){
   const source=this.findHash.get(0,key)
   if(!source)this.addDiff(key,'target-only')
   else if(source.hash!==hash)this.addDiff(key,'changed')
   else this.counts.same++
  }
  this.bytes+=payload.byteLength
  if(++this.count>=300||this.bytes>=4*1024*1024){this.flush();await yieldNow();requireActive(signal)}
  return {accepted:true,bytes:valueBytes.byteLength}
 }
 async finish(signal:AbortSignal){
  this.flush()
  let after=''
  for(;;){
   requireActive(signal)
   const rows=this.sourceBatch.all(after) as {key:string;matched:number}[]
   if(!rows.length)break
   this.begin()
   for(const row of rows){if(!row.matched)this.addDiff(row.key,'source-only');after=row.key}
   this.flush();await yieldNow()
  }
 }
 private keyPreview(key:string){
  const row=this.db.prepare('SELECT key_preview FROM rows WHERE side=0 AND key=? UNION ALL SELECT key_preview FROM rows WHERE side=1 AND key=? LIMIT 1').get(key,key) as {key_preview:Uint8Array}|undefined
  if(!row)throw Error('DATA_COMPARE: 比较结果不存在')
  return this.open<string>(row.key_preview)
 }
 private entry(side:0|1,key:string){const row=this.db.prepare('SELECT payload FROM rows WHERE side=? AND key=?').get(side,key) as {payload:Uint8Array}|undefined;return row?this.open<Payload>(row.payload):undefined}
 page(filter:CompareFilter,offset:number,limit:number):ComparePage{
  if(this.disposed)throw Error('DATA_COMPARE: 比较结果不存在')
  if(!['all','source-only','target-only','changed'].includes(filter)||!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200)throw Error('DATA_COMPARE: 比较参数无效')
  const selected=filter==='all'?this.db.prepare('SELECT id,kind,key FROM differences ORDER BY id LIMIT ? OFFSET ?').all(limit,offset):this.db.prepare('SELECT id,kind,key FROM differences WHERE kind=? ORDER BY id LIMIT ? OFFSET ?').all(filter,limit,offset)
  const total=filter==='all'?this.counts.sourceOnly+this.counts.targetOnly+this.counts.changed:this.counts[diffKind(filter)]
  return {offset,limit,total,items:(selected as {id:number;kind:CompareKind;key:string}[]).map(row=>({id:row.id,kind:row.kind,key:this.keyPreview(row.key)}))}
 }
 selection(kinds:CompareKind[],ids?:number[]){
  const counts={sourceOnly:0,targetOnly:0,changed:0,same:0}
  if(ids){
   const find=this.db.prepare('SELECT kind FROM differences WHERE id=?')
   for(const id of ids){const row=find.get(id) as {kind:CompareKind}|undefined;if(!row||!kinds.includes(row.kind))throw Error('DATA_SYNC: 差异选择无效');counts[diffKind(row.kind)]++}
  }else for(const kind of kinds)counts[diffKind(kind)]=this.counts[diffKind(kind)]
  return counts
 }
 async *selected(kinds:CompareKind[],ids:number[]|undefined,signal:AbortSignal):AsyncIterable<SyncDifference>{
  const select=this.db.prepare('SELECT id,kind,key FROM differences WHERE id=?')
  const batch=this.db.prepare('SELECT id,kind,key FROM differences WHERE id>? ORDER BY id LIMIT 300')
  let after=0,index=0
  for(;;){
   requireActive(signal)
   const rows=(ids?ids.slice(index,index+300).map(id=>select.get(id)):batch.all(after)) as {id:number;kind:CompareKind;key:string}[]
   if(!rows.length)break
   for(const row of rows){
    requireActive(signal)
    if(!row)throw Error('DATA_SYNC: 差异选择无效')
    after=row.id;index++
    if(!kinds.includes(row.kind))continue
    yield {id:row.id,kind:row.kind,source:this.entry(0,row.key),target:this.entry(1,row.key)}
   }
   await yieldNow()
  }
 }
 detail(id:number):CompareDetail{
  if(this.disposed||!Number.isSafeInteger(id)||id<1)throw Error('DATA_COMPARE: 比较结果不存在')
  const row=this.db.prepare('SELECT id,kind,key FROM differences WHERE id=?').get(id) as {id:number;kind:CompareKind;key:string}|undefined
  if(!row)throw Error('DATA_COMPARE: 比较结果不存在')
  const a=this.entry(0,row.key),b=this.entry(1,row.key)
  const fields=a&&b?[...new Set([...Object.keys(a.value),...Object.keys(b.value)])].filter(k=>Object.hasOwn(a.value,k)!==Object.hasOwn(b.value,k)||JSON.stringify(a.value[k])!==JSON.stringify(b.value[k])):[]
  const source=a?preview(a.value,128*1024):undefined,target=b?preview(b.value,128*1024):undefined
  return {id:row.id,kind:row.kind,key:preview((a||b)!.key,2048).text,source:source?.text,target:target?.text,sourceTruncated:source?.truncated||false,targetTruncated:target?.truncated||false,changedFields:fields.slice(0,1000)}
 }
 async close(){
  if(this.disposed)return
  this.disposed=true
  try{if(this.tx)this.db.exec('ROLLBACK')}finally{try{this.db.close()}finally{this.key.fill(0);this.fingerprintKey.fill(0);await rm(this.folder,{recursive:true,force:true})}}
 }
}

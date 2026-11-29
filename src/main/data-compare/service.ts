import {randomUUID,createHash} from 'node:crypto'
import type {ConnectionConfig,DatabaseKind} from '../../shared/types'
import {comparePairSupported,normalizeCompareRequest,newCompareCounts,type CompareJob,type CompareRequest,type CompareFilter,type CompareLocation} from '../../shared/data-compare'
import {protectedDatabase} from '../../shared/database-admin'
import {openEndpoint} from '../migration/service'
import type {MigrationEndpoint} from '../migration/endpoint'
import {requireActive} from '../migration/endpoint'
import {MysqlMigrationEndpoint,migrationError} from '../migration/mysql-endpoint'
import {SqliteMigrationEndpoint} from '../migration/sqlite-endpoint'
import {MongoMigrationEndpoint} from '../migration/mongo-endpoint'
import {ClickHouseMigrationEndpoint} from '../migration/clickhouse-endpoint'
import {RedisMigrationEndpoint} from '../migration/redis-endpoint'
import {mappingFields} from '../migration/mapping'
import {dataShape,mysqlUpsertKeys,type SchemaObject} from '../migration/mysql-schema'
import {sqliteShape,sqliteUpsertKeys} from '../migration/sqlite-shape'
import type {SqliteProcessFactory} from '../operations/sqlite-client'
import {CompareLedger,type CompareRecord} from './ledger'
type Active={job:CompareJob;controller:AbortController;done:Promise<void>;ledger?:CompareLedger}
const failure=(message:string)=>Error('DATA_COMPARE: '+message)
function safeMessage(e:unknown){return e instanceof Error&&/^DATA_COMPARE:/.test(e.message)?e.message:migrationError(e)}
const ordinary=(object?:SchemaObject)=>!!object&&(object.shape?.safe===true||(object.details as {safe?:boolean}|undefined)?.safe===true)
const shapeKey=(o?:SchemaObject)=>createHash('sha256').update(JSON.stringify(o?{...o,definition:o.shape?.safe?undefined:o.definition}:null)).digest('hex')
function keyFieldValue(value:unknown){
 if(value===null||value===undefined)throw failure('比较键不能为空')
 return value
}
function columnsFor(kind:DatabaseKind,a:SchemaObject,b:SchemaObject,request:CompareRequest){
 const fields=mappingFields(kind,a),other=mappingFields(kind,b)
 const signature=(list:typeof fields)=>list.map(f=>[f.name,f.type]).sort((x,y)=>String(x[0]).localeCompare(String(y[0])))
 if(kind==='mysql'||kind==='mariadb'){
  if(!a.shape||!b.shape||!dataShape(a.shape,b.shape,true))throw failure('源与目标字段定义不兼容')
 }else if(JSON.stringify(signature(fields))!==JSON.stringify(signature(other)))throw failure('源与目标字段定义不兼容')
 if(!fields.length)throw failure('没有可比较字段')
 let keys=request.keys
 if(!keys){
  if(kind==='sqlite')keys=sqliteUpsertKeys(sqliteShape(a))
  else if(kind==='mysql'||kind==='mariadb'){
   // A separate unique index does not make the primary key unsuitable
   // for read-only comparison; omit it for this metadata helper only.
   const pk=(o:SchemaObject)=>o.shape&&mysqlUpsertKeys({...o.shape,indexes:o.shape.indexes.filter(i=>i.name==='PRIMARY')})
   keys=pk(a)
   if(JSON.stringify(keys)!==JSON.stringify(pk(b)))throw failure('源与目标主键不一致')
  }
  if(kind==='sqlite'&&JSON.stringify(keys)!==JSON.stringify(sqliteUpsertKeys(sqliteShape(b))))throw failure('源与目标主键不一致')
 }
 if(!keys?.length||keys.some(k=>!fields.some(f=>f.name===k)))throw failure('请选择非空且唯一的比较字段')
 return {columns:fields.map(f=>f.name).sort(),keys}
}
async function* ordinaryRows(endpoint:MigrationEndpoint,location:CompareLocation,columns:string[],keys:string[]):AsyncIterable<CompareRecord>{
 let rows:AsyncIterable<Record<string,unknown>>
 if(endpoint instanceof MysqlMigrationEndpoint||endpoint instanceof SqliteMigrationEndpoint)rows=endpoint.fileRows(location.database,location.entity!,columns,undefined,true)
 else if(endpoint instanceof ClickHouseMigrationEndpoint)rows=endpoint.mappedRows(location.database,location.entity!,columns)
 else throw failure('当前对象不支持数据比较')
 for await(const row of rows){
  const value=Object.fromEntries(columns.map(name=>{if(!Object.hasOwn(row,name))throw failure('比较时字段定义已变化');return [name,row[name]]}))
  yield {key:Object.fromEntries(keys.map(name=>[name,keyFieldValue(value[name])])),value}
 }
}
async function* redisRows(endpoint:RedisMigrationEndpoint,location:CompareLocation,pattern:string):AsyncIterable<CompareRecord>{
 for await(const key of endpoint.archiveKeys(location.database,pattern)){
  const record=await endpoint.archiveRead(location.database,key)
  if(!record)continue
  // RDB encoding may differ for equal logical sets/hash values. This
  // deliberately compares native serialized data, not semantic equality.
  // Expiry is displayed separately but excluded from the content hash.
  yield {key:{base64:record.keyBase64,text:Buffer.from(record.keyBase64,'base64').toString('utf8')},keyBytes:key,value:{type:record.type,expiresAt:record.expiresAt,dumpBase64:record.dumpBase64},valueBytes:Buffer.from(JSON.stringify([record.type,record.dumpBase64]))}
 }
}
export class DataCompareService{
 private active=new Map<number,Active>()
 constructor(private getConfig:(id:string)=>ConnectionConfig,private sqliteFactory?:SqliteProcessFactory,private sqliteModulePath?:string){}
 private checked(owner:number,id:unknown){
  const active=this.active.get(owner)
  if(!active||active.job.id!==id)throw failure('比较结果不存在')
  return active
 }
 start(owner:number,input:unknown){
  const request=normalizeCompareRequest(input),source=this.getConfig(request.source.connectionId),target=this.getConfig(request.target.connectionId)
  if(!comparePairSupported(source.kind,target.kind)||(source.kind==='redis')!==!!request.redisPattern)throw failure('当前数据库组合不支持数据比较')
  for(const [config,location] of [[source,request.source],[target,request.target]] as const){
   if(protectedDatabase(config.kind,location.database)||config.kind==='clickhouse'&&['system','information_schema'].includes(location.database.toLowerCase()))throw failure('不允许操作系统数据库')
  }
  const prior=this.active.get(owner)
  if(prior?.job.state==='running')throw failure('当前比较任务正在执行')
  prior?.controller.abort()
  const controller=new AbortController(),job:CompareJob={id:randomUUID(),request,kind:source.kind,state:'running',phase:'checking',startedAt:Date.now(),sourceRead:0,targetRead:0,bytesRead:0,counts:newCompareCounts(),keys:[]}
  const item:Active={job,controller,done:Promise.resolve()}
  this.active.set(owner,item)
  item.done=(async()=>{
   try{if(prior){await prior.done;await prior.ledger?.close()}await this.execute(item,source,target)}
   catch(e){job.state=controller.signal.aborted?'cancelled':'failed';job.phase='finished';job.error=safeMessage(e);job.endedAt=Date.now()}
  })()
  return structuredClone(job)
 }
 private async execute(active:Active,sourceConfig:ConnectionConfig,targetConfig:ConnectionConfig){
  const {job,controller}=active,{signal}=controller,request=job.request
  let s:MigrationEndpoint|undefined,t:MigrationEndpoint|undefined
  try{
   active.ledger=await CompareLedger.create()
   requireActive(signal)
   s=await openEndpoint(sourceConfig,signal,this.sqliteFactory,this.sqliteModulePath)
   t=await openEndpoint(targetConfig,signal,this.sqliteFactory,this.sqliteModulePath)
   if(s.identity===t.identity&&request.source.database.toLowerCase()===request.target.database.toLowerCase()&&request.source.entity?.toLowerCase()===request.target.entity?.toLowerCase())throw failure('源与目标不能是同一对象')
   await s.startSourceSnapshot();await t.startSourceSnapshot()
   let from:AsyncIterable<CompareRecord>,to:AsyncIterable<CompareRecord>,a:SchemaObject|undefined,b:SchemaObject|undefined
   if(s instanceof RedisMigrationEndpoint&&t instanceof RedisMigrationEndpoint){
    from=redisRows(s,request.source,request.redisPattern!);to=redisRows(t,request.target,request.redisPattern!);job.keys=['Key']
   }else{
    a=(await s.schema(request.source.database,[request.source.entity!])).objects[0]
    b=(await t.schema(request.target.database,[request.target.entity!])).objects[0]
    if(!ordinary(a)||!ordinary(b))throw failure('源或目标对象不存在或结构不受支持')
    if(s instanceof MongoMigrationEndpoint&&t instanceof MongoMigrationEndpoint){
     if(request.keys&&JSON.stringify(request.keys)!=='["_id"]')throw failure('MongoDB 使用 _id 比较')
     job.keys=['_id'];from=s.compareRows(request.source.database,request.source.entity!);to=t.compareRows(request.target.database,request.target.entity!)
    }else{
     const {columns,keys}=columnsFor(s.kind,a!,b!,request);job.keys=keys
     from=ordinaryRows(s,request.source,columns,keys);to=ordinaryRows(t,request.target,columns,keys)
    }
   }
   for(const [side,rows] of [[0,from],[1,to]] as const){
    job.phase=side===0?'source':'target'
    for await(const row of rows){
     const result=await active.ledger.add(side,row,signal,s.kind==='redis')
     if(result.accepted){if(side===0)job.sourceRead++;else job.targetRead++;job.bytesRead+=result.bytes}
     job.counts={...active.ledger.counts}
    }
   }
   if(a&&b&&(shapeKey(a)!==shapeKey((await s.schema(request.source.database,[a.name])).objects[0])||shapeKey(b)!==shapeKey((await t.schema(request.target.database,[b.name])).objects[0])))throw failure('比较过程中对象结构发生变化')
   job.phase='matching'
   await active.ledger.finish(signal)
   job.counts={...active.ledger.counts}
   requireActive(signal)
  }catch(e){job.state=signal.aborted?'cancelled':'failed';job.error=safeMessage(e);await active.ledger?.close().catch(()=>{});active.ledger=undefined}
  finally{await Promise.allSettled([s?.close(),t?.close()]);if(job.state==='running')job.state=signal.aborted?'cancelled':'completed';if(job.state==='cancelled'){await active.ledger?.close().catch(()=>{});active.ledger=undefined};job.phase='finished';job.endedAt=Date.now()}
 }
 status(owner:number,id:unknown){return structuredClone(this.checked(owner,id).job)}
 page(owner:number,id:unknown,filter:CompareFilter,offset:number,limit:number){
  const item=this.checked(owner,id)
  if(item.job.state!=='completed'||!item.ledger)throw failure('比较尚未完成')
  return item.ledger.page(filter,offset,limit)
 }
 detail(owner:number,id:unknown,recordId:number){
  const item=this.checked(owner,id)
  if(item.job.state!=='completed'||!item.ledger)throw failure('比较尚未完成')
  return item.ledger.detail(recordId)
 }
 cancel(owner:number,id:unknown){const item=this.checked(owner,id);if(item.job.state==='running')item.controller.abort()}
 async closeOwner(owner:number){
  const item=this.active.get(owner)
  if(!item)return
  item.controller.abort();await item.done.catch(()=>{});await item.ledger?.close()
  if(this.active.get(owner)===item)this.active.delete(owner)
 }
 async closeAll(){await Promise.allSettled([...this.active.keys()].map(owner=>this.closeOwner(owner)))}
}

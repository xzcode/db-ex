import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {DataCompareService} from '../src/main/data-compare/service'
import {newConnectionConfig} from '../src/shared/connection-form'
import type {CompareRequest} from '../src/shared/data-compare'
const dir=await mkdtemp(join(tmpdir(),'dbex-m13-sqlite-')),path=join(dir,'fixture.sqlite')
const db=new DatabaseSync(path),owner=73
const configs={source:{...newConnectionConfig('sqlite'),filePath:path,name:'Source fixture'},target:{...newConnectionConfig('sqlite'),filePath:path,name:'Target alias'}}
const service=new DataCompareService(id=>configs[id as keyof typeof configs],undefined,resolve('dist-electron/sqlite-worker.cjs'))
const request=(a:string,b:string,keys?:string[]):CompareRequest=>({source:{connectionId:'source',database:'main',entity:a},target:{connectionId:'target',database:'main',entity:b},...(keys?{keys}:{})})
async function finish(id:string){
 for(let i=0;i<7200;i++){const job=service.status(owner,id);if(job.state!=='running')return job;await new Promise(r=>setTimeout(r,25))}
 throw Error('Comparison timed out')
}
try{
 db.exec("CREATE TABLE source_rows(id INTEGER NOT NULL, region TEXT NOT NULL, amount TEXT, payload BLOB, score REAL, PRIMARY KEY(id,region)) WITHOUT ROWID; CREATE TABLE target_rows(id INTEGER NOT NULL, region TEXT NOT NULL, amount TEXT,payload BLOB, score REAL, PRIMARY KEY(id,region)) WITHOUT ROWID; CREATE TABLE duplicates(id INTEGER, note TEXT); CREATE TABLE duplicate_target(id INTEGER, note TEXT); INSERT INTO duplicates VALUES(1,'a'),(1,'b'); INSERT INTO duplicate_target VALUES(1,'a'); CREATE TABLE null_keys(id INTEGER, note TEXT); INSERT INTO null_keys VALUES(NULL,'a')")
 const insertA=db.prepare('INSERT INTO source_rows VALUES(?,?,?,?,?)'),insertB=db.prepare('INSERT INTO target_rows VALUES(?,?,?,?,?)')
 const total=100000
 db.exec('BEGIN')
 for(let i=1;i<=total;i++){
  const data=[i,'中文','12345678901234567890.12345678',Buffer.from([0,255,i%256]),0.25]
  insertA.run(...data)
  if(i!==4)insertB.run(...(i===3?[i,'中文','12345678901234567890.12345679',Buffer.from([0,255,i%256]),0.25]:data))
 }
 insertA.run(9223372036854775807n,'中文',null,Buffer.from([255,0]),0.125)
 insertB.run(9223372036854775807n,'中文',null,Buffer.from([255,0]),0.125)
 insertB.run(100001,'中文','target-only',Buffer.from([42]),0.25)
 db.exec('COMMIT')
 const start=Date.now(),job=service.start(owner,request('source_rows','target_rows'))
 assert.throws(()=>service.status(owner+1,job.id),/DATA_COMPARE/)
 assert.throws(()=>service.start(owner,request('source_rows','target_rows')),/DATA_COMPARE/)
 const done=await finish(job.id)
 assert.equal(done.state,'completed',JSON.stringify(done));assert.deepEqual(done.keys,['id','region'])
 assert.deepEqual(done.counts,{same:99999,sourceOnly:1,targetOnly:1,changed:1})
 assert.equal(done.sourceRead,100001);assert.equal(done.targetRead,100001)
 assert.equal(service.page(owner,job.id,'all',0,50).total,3)
 const changed=service.detail(owner,job.id,service.page(owner,job.id,'changed',0,50).items[0]!.id)
 assert.deepEqual(changed.changedFields,['amount']);assert.match(changed.source!,/12345678901234567890.12345678/)
 assert.throws(()=>service.page(owner+1,job.id,'all',0,50),/DATA_COMPARE/)
 console.log('M13 SQLite 100,001 records per side exact composite-key comparison passed in '+(Date.now()-start)+' ms')
 const duplicate=await finish(service.start(owner,request('duplicates','duplicate_target',['id'])).id)
 assert.equal(duplicate.state,'failed',JSON.stringify(duplicate));assert.match(duplicate.error!,/比较键重复/)
 assert.throws(()=>service.page(owner,duplicate.id,'all',0,50),/DATA_COMPARE/)
 const nullKey=await finish(service.start(owner,request('null_keys','duplicate_target',['id'])).id)
 assert.equal(nullKey.state,'failed');assert.match(nullKey.error!,/比较键不能为空/)
 const alias=await finish(service.start(owner,request('source_rows','source_rows')).id)
 assert.equal(alias.state,'failed');assert.match(alias.error!,/同一对象/)
 const cancelled=service.start(owner,request('source_rows','target_rows'));service.cancel(owner,cancelled.id)
 assert.equal((await finish(cancelled.id)).state,'cancelled')
 assert.equal(db.prepare('SELECT count(*) AS n FROM source_rows').get()?.n,100001)
 assert.equal(db.prepare('SELECT count(*) AS n FROM target_rows').get()?.n,100001)
 await service.closeOwner(owner);assert.throws(()=>service.status(owner,cancelled.id),/DATA_COMPARE/)
 console.log('M13 SQLite owner guard, non-null/unique-key rejection, alias rejection, cancellation, no-write and cleanup passed')
}finally{await service.closeAll();db.close();await rm(dir,{recursive:true,force:true})}

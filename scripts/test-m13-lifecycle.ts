import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {forkSqliteProcess,type SqliteProcessFactory} from '../src/main/operations/sqlite-client'
import {DataCompareService} from '../src/main/data-compare/service'
import {newConnectionConfig} from '../src/shared/connection-form'
import type {CompareRequest} from '../src/shared/data-compare'

const dir=await mkdtemp(join(tmpdir(),'dbex-m13-lifecycle-')),path=join(dir,'fixture.sqlite')
const db=new DatabaseSync(path)
const config={...newConnectionConfig('sqlite'),filePath:path,name:'Lifecycle fixture'}
const owner=129
let holding=false
const exits:(()=>void)[]=[]
// Real SQLite subprocesses, with explicit control of the completion callback.
// This makes the race reproducible without relying on a slow CI runner.
const factory:SqliteProcessFactory=modulePath=>{
 const child=forkSqliteProcess(modulePath)
 return {...child,onExit:callback=>child.onExit(()=>{if(holding)exits.push(callback);else callback()})}
}
const service=new DataCompareService(()=>config,factory,resolve('dist-electron/sqlite-worker.cjs'))
const request=(entity:string,target='target',keys?:string[]):CompareRequest=>({source:{connectionId:'source',database:'main',entity},target:{connectionId:'target',database:'main',entity:target},...(keys?{keys}:{})})
async function until<T>(fn:()=>T|undefined):Promise<T>{
 for(let i=0;i<1000;i++){const v=fn();if(v!==undefined)return v;await delay(10)}
 throw Error('Lifecycle fixture timed out')
}
function release(){holding=false;for(const callback of exits.splice(0))callback()}
async function finish(id:string){
 return until(()=>{const job=service.status(owner,id);return job.state!=='queued'&&job.state!=='running'?job:undefined})
}
async function heldComparison(req:CompareRequest,expected:'completed'|'failed'|'cancelled',diagnostic?:RegExp){
 holding=true
 const {id}=service.start(owner,req)
 try{
  await until(()=>exits.length===2?true:undefined)
  const whileClosing=service.status(owner,id)
  assert.equal(whileClosing.state,'running','Terminal state must not be visible before worker cleanup')
  assert.equal(whileClosing.endedAt,undefined)
  assert.throws(()=>service.start(owner,request('valid')),/正在执行/)
  if(expected==='cancelled')service.cancel(owner,id)
 }finally{release()}
 const done=await finish(id)
 assert.equal(done.state,expected,JSON.stringify(done))
 assert.equal(done.phase,'finished')
 assert(done.endedAt)
 if(diagnostic)assert.match(done.error||'',diagnostic)
 // No sleep after the reported terminal state: the next operation must
 // be accepted immediately, even for failure and cancellation.
}
try{
 db.exec("CREATE TABLE valid(id INTEGER PRIMARY KEY,note TEXT); CREATE TABLE target(id INTEGER PRIMARY KEY,note TEXT); CREATE TABLE duplicates(id INTEGER,note TEXT); CREATE TABLE null_keys(id INTEGER,note TEXT); INSERT INTO valid VALUES(1,'source'); INSERT INTO target VALUES(1,'target'); INSERT INTO duplicates VALUES(1,'a'),(1,'b'); INSERT INTO null_keys VALUES(NULL,'a')")
 await heldComparison(request('duplicates','target',['id']),'failed',/比较键重复/)
 await heldComparison(request('null_keys','target',['id']),'failed',/比较键不能为空/)
 await heldComparison(request('valid','valid'),'failed',/同一对象/)
 await heldComparison(request('valid'),'cancelled')
 await heldComparison(request('valid'),'completed')
 const jobs=service.startBatch(owner,[request('duplicates','target',['id']),request('valid')])
 const done=await Promise.all(jobs.map(j=>finish(j.id)))
 assert.deepEqual(done.map(j=>j.state),['failed','completed'])
 const plan=service.prepare(owner,{selections:[{comparisonId:done[1]!.id,kinds:['changed']}]})
 assert.equal(plan.counts.changed,1)
 // A batch terminal state is also immediately reusable.
 const next=service.start(owner,request('valid'))
 assert.equal((await finish(next.id)).state,'completed')
 assert.equal(db.prepare('SELECT note FROM target').get()?.note,'target')
 console.log('M13 lifecycle: delayed worker exits, duplicate/null/alias failures, cancellation, success, immediate restart and mixed batch passed')
}finally{release();await service.closeAll();db.close();await rm(dir,{recursive:true,force:true})}

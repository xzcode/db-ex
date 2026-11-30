import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {DataCompareService} from '../src/main/data-compare/service'
import {SyncHistory} from '../src/main/data-compare/sync-history'
import {newConnectionConfig} from '../src/shared/connection-form'
import type {CompareRequest,SyncJob,CompareKind} from '../src/shared/data-compare'
const folder=await mkdtemp(join(tmpdir(),'dbex-m13-sync-')),sourcePath=join(folder,'source.sqlite'),targetPath=join(folder,'target.sqlite')
const s=new DatabaseSync(sourcePath),t=new DatabaseSync(targetPath),owner=117
const configs={source:{...newConnectionConfig('sqlite'),filePath:sourcePath,name:'Source fixture'},target:{...newConnectionConfig('sqlite'),filePath:targetPath,name:'Target fixture'},alias:{...newConnectionConfig('sqlite'),filePath:targetPath,name:'Target alias'}}
let persisted:SyncJob[]=[]
const io={async read(){return structuredClone(persisted)},async write(v:SyncJob[]){persisted=structuredClone(v)}}
const history=new SyncHistory(io);await history.init()
const service=new DataCompareService(id=>configs[id as keyof typeof configs],undefined,resolve('dist-electron/sqlite-worker.cjs'),history)
const req=(name:string,target=name,connectionId='target'):CompareRequest=>({source:{connectionId:'source',database:'main',entity:name},target:{connectionId,database:'main',entity:target}})
async function compare(requests:CompareRequest[]){
 const jobs=service.startBatch(owner,requests)
 for(let i=0;i<4000;i++){
  const list=service.list(owner)
  if(list.every(v=>v.state!=='running'&&v.state!=='queued')){assert(list.every(v=>v.state==='completed'),JSON.stringify(list));return list}
  await new Promise(r=>setTimeout(r,15))
 }
 throw Error('compare timed out')
}
async function finish(id:string){
 for(let i=0;i<4000;i++){const job=service.syncStatus(owner,id);if(job.state!=='running'&&job.endedAt){await new Promise(r=>setTimeout(r,30));return job}await new Promise(r=>setTimeout(r,15))}
 throw Error('sync timed out')
}
const prepare=(ids:string[],kinds:CompareKind[]=['source-only','changed','target-only'])=>service.prepare(owner,{selections:ids.map(comparisonId=>({comparisonId,kinds}))})
const sql='(id INTEGER PRIMARY KEY, amount TEXT, payload BLOB, score REAL)'
const seed=(db:DatabaseSync,name:string,rows:unknown[][])=>{db.exec('DELETE FROM '+name);for(const row of rows)db.prepare('INSERT INTO '+name+' VALUES(?,?,?,?)').run(...row as any[])}
const one=[1,'precise source',Buffer.from([0,255,128]),0.25],two=[2,'new',Buffer.from([255]),0.125],old=[1,'old',Buffer.from([0,255,128]),0.25],extra=[3,'remove',Buffer.from([1]),0.5]
try{
 for(const name of ['a','b','rollback']){s.exec('CREATE TABLE '+name+sql);t.exec('CREATE TABLE '+name+sql);seed(s,name,[one,two]);seed(t,name,[old,extra])}
 const jobs=await compare([req('a'),req('b')]);assert.equal(jobs.length,2)
 const plan=prepare(jobs.map(j=>j.id));assert(plan.writable);assert.deepEqual(plan.counts,{sourceOnly:2,changed:2,targetOnly:2,same:0})
 const report=join(folder,'review.jsonl');await service.exportPlan(owner,plan.id,report)
 const lines=(await readFile(report,'utf8')).trim().split('\n').map(line=>JSON.parse(line));assert.equal(lines.length,7);assert.equal(lines[0].type,'DBEX_COMPARE_REVIEW');assert(lines.some(x=>x.operation==='delete'));assert(lines.some(x=>x.source?.value.payload?.$dbexBinary==='AP+A'))
 await assert.rejects(service.exportPlan(owner,plan.id,report),/OUTPUT_EXISTS/)
 assert.throws(()=>service.confirmation(owner+1,plan.id),/DATA_SYNC/)
 const completed=await finish(service.apply(owner,plan.id).id)
 assert.equal(completed.state,'completed',JSON.stringify(completed));assert.equal(completed.committed,6);assert.equal(completed.pending,0)
 for(const name of ['a','b'])assert.deepEqual(t.prepare('SELECT * FROM '+name+' ORDER BY id').all(),s.prepare('SELECT * FROM '+name+' ORDER BY id').all())
 assert.throws(()=>service.apply(owner,plan.id),/DATA_SYNC/)
 assert.throws(()=>prepare(jobs.map(j=>j.id)),/DATA_SYNC/)
 const [recompare]=await compare([req('a')]);assert.deepEqual(recompare!.counts,{same:2,sourceOnly:0,changed:0,targetOnly:0})
 // Conflict after earlier planned row write: whole relational object rolls back.
 const [base]=await compare([req('rollback')]);const bad=prepare([base!.id])
 t.exec("UPDATE rollback SET amount='external edit' WHERE id=3")
 const failed=await finish(service.apply(owner,bad.id).id)
 assert.equal(failed.state,'failed',JSON.stringify(failed));assert.equal(failed.committed,0);assert.equal(failed.pending,0);assert(failed.objects[0]!.conflictId)
 assert.equal(t.prepare('SELECT amount FROM rollback WHERE id=1').get()?.amount,'old')
 assert.equal(t.prepare('SELECT amount FROM rollback WHERE id=3').get()?.amount,'external edit')
 assert.equal(t.prepare('SELECT count(*) AS n FROM rollback WHERE id=2').get()?.n,0)
 // Source-side stale record cannot overwrite target.
 const [sourceChanged]=await compare([req('rollback')]);const stale=prepare([sourceChanged!.id],['changed'])
 s.exec("UPDATE rollback SET amount='source changed again' WHERE id=1")
 const srcFailed=await finish(service.apply(owner,stale.id).id);assert.equal(srcFailed.state,'failed');assert(srcFailed.objects[0]!.conflictId)
 assert.equal(t.prepare('SELECT amount FROM rollback WHERE id=1').get()?.amount,'old')
 // Distinct saved profiles resolving to the same physical target are not separate write scopes.
 const aliasJobs=await compare([req('rollback'),req('rollback','rollback','alias')])
 assert.throws(()=>prepare(aliasJobs.map(x=>x.id)),/重叠/)
 // A batch can partially commit one object; next object's failure is reported.
 seed(s,'a',[one,two]);seed(t,'a',[old,extra]);seed(s,'b',[one,two]);seed(t,'b',[old,extra])
 const multi=await compare([req('a'),req('b')]);const partialPlan=prepare(multi.map(x=>x.id))
 t.exec("UPDATE b SET amount='external b' WHERE id=1")
 const partial=await finish(service.apply(owner,partialPlan.id).id)
 assert.equal(partial.state,'partial',JSON.stringify(partial));assert.equal(partial.committed,3);assert.equal(partial.objects[0]?.state,'completed');assert.equal(partial.objects[1]?.state,'failed')
 assert.equal(t.prepare('SELECT amount FROM b WHERE id=1').get()?.amount,'external b')
 // History has no row values and interrupted jobs are never replayed.
 assert(!JSON.stringify(persisted).includes('precise source'))
 const interrupted={...structuredClone(partial),id:'interrupted-fixture',state:'running' as const,objects:[{...partial.objects[0]!,state:'running' as const}]}
 persisted.push(interrupted)
 const reopened=new SyncHistory(io);await reopened.init();assert.equal(reopened.list().find(j=>j.id===interrupted.id)?.state,'uncertain')
 console.log('M13 SQLite: multi-object insert/update/delete, full export, no clobber, consumed plans, owner/alias checks, source/target stale conflicts, atomic rollback, partial batch and interrupted history passed')
}finally{await service.closeAll();s.close();t.close();await rm(folder,{recursive:true,force:true})}

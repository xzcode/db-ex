import {mkdtemp,open,rm} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {publishNewFile} from '../operations/publish-file'
import {randomUUID,createHash} from 'node:crypto'
import type {ConnectionConfig,DatabaseKind} from '../../shared/types'
import {comparePairSupported,normalizeCompareRequest,newCompareCounts,type CompareJob,type CompareRequest,type CompareFilter,type CompareLocation,normalizeCompareBatch,normalizeSyncRequest,type CompareSelection,type SyncPlan,type SyncJob,type SyncObjectResult,type SyncPlanEntry,type CompareCounts,compareKinds} from '../../shared/data-compare'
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
import {syncError,conflict,sameRecord,sameRedisRecord,primaryKeys,bsonExactFilter,bsonDocument,type StoredCompareRecord,type SyncDifference} from './sync-record'
import type {SyncHistory} from './sync-history'
type Meta={sourceIdentity:string;targetIdentity:string;sourceConfig:string;targetConfig:string;source?:SchemaObject;target?:SchemaObject;columns:string[];keys:string[];writable:boolean;reason?:string}
type CompareOutcome={state:'completed'|'failed'|'cancelled';error?:string;phase:'finished';endedAt:number}
type Active={job:CompareJob;ledger?:CompareLedger;meta?:Meta;consumed?:boolean}
type PrivatePlan={plan:SyncPlan;selections:CompareSelection[];items:Active[]}
type Context={items:Active[];controller:AbortController;done:Promise<void>;plan?:PrivatePlan;sync?:SyncJob;syncActive?:boolean;busy:boolean;closing:boolean}
const hashConfig=(c:ConnectionConfig)=>createHash('sha256').update(JSON.stringify(c)).digest('hex')
const totalOf=(counts:CompareCounts)=>counts.sourceOnly+counts.targetOnly+counts.changed
const addCounts=(a:CompareCounts,b:CompareCounts)=>({sourceOnly:a.sourceOnly+b.sourceOnly,targetOnly:a.targetOnly+b.targetOnly,changed:a.changed+b.changed,same:a.same+b.same})
const isSQL=(e:MigrationEndpoint):e is MysqlMigrationEndpoint|SqliteMigrationEndpoint=>e instanceof MysqlMigrationEndpoint||e instanceof SqliteMigrationEndpoint
const sameKeyList=(a?:string[],b?:string[])=>!!a&&!!b&&JSON.stringify(a)===JSON.stringify(b)
const scope=(identity:string,l:CompareLocation)=>JSON.stringify([identity,l.database.toLowerCase(),l.entity?.toLowerCase()||''])

const failure=(message:string)=>Error('DATA_COMPARE: '+message)
function safeMessage(e:unknown){return e instanceof Error&&/^(DATA_COMPARE|DATA_SYNC|DATA_SYNC_CONFLICT):/.test(e.message)?e.message:migrationError(e)}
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
 private owners=new Map<number,Context>()
 private targetLocks=new Set<string>()
 constructor(private getConfig:(id:string)=>ConnectionConfig,private sqliteFactory?:SqliteProcessFactory,private sqliteModulePath?:string,private history?:SyncHistory){}
 private checked(owner:number,id:unknown){
  const context=this.owners.get(owner),item=context?.items.find(x=>x.job.id===id)
  if(!context||!item||context.closing)throw failure('比较结果不存在')
  return item
 }
 private completed(owner:number,id:unknown){
  const item=this.checked(owner,id)
  if(item.job.state!=='completed'||!item.ledger||!item.meta)throw failure('比较尚未完成')
  return item as Active&{ledger:CompareLedger;meta:Meta}
 }
 private configs(request:CompareRequest){
  const source=this.getConfig(request.source.connectionId),target=this.getConfig(request.target.connectionId)
  if(!comparePairSupported(source.kind,target.kind)||(source.kind==='redis')!==!!request.redisPattern)throw failure('当前数据库组合不支持数据比较')
  for(const [config,location] of [[source,request.source],[target,request.target]] as const){
   if(protectedDatabase(config.kind,location.database)||config.kind==='clickhouse'&&['system','information_schema'].includes(location.database.toLowerCase()))throw failure('不允许操作系统数据库')
  }
  return {source,target}
 }
 start(owner:number,input:unknown){return this.startBatch(owner,[input])[0]!}
 startBatch(owner:number,input:unknown){
  const requests=normalizeCompareBatch(input),configs=requests.map(r=>this.configs(r)),prior=this.owners.get(owner)
  if(prior?.busy||prior?.closing)throw failure('当前比较任务正在执行')
  const controller=new AbortController()
  const items:Active[]=requests.map((request,i)=>({job:{id:randomUUID(),request,kind:configs[i]!.source.kind,state:'queued',phase:'checking',startedAt:Date.now(),sourceRead:0,targetRead:0,bytesRead:0,counts:newCompareCounts(),keys:[]}}))
  items[0]!.job.state='running'
  const context:Context={items,controller,done:Promise.resolve(),busy:true,closing:false}
  this.owners.set(owner,context)
  context.done=(async()=>{
   try{
    if(prior){await prior.done;await Promise.allSettled(prior.items.map(v=>v.ledger?.close()))}
    for(const [i,item] of items.entries()){
     if(controller.signal.aborted){item.job.state='cancelled';item.job.phase='finished';item.job.endedAt=Date.now();continue}
     item.job.state='running';item.job.startedAt=Date.now()
     // Publish the terminal state only after execute has finished all cleanup.
     // The last item's state and the context's idle transition below happen
     // in the same synchronous continuation, with no intervening await.
     Object.assign(item.job,await this.execute(item,controller.signal,configs[i]!.source,configs[i]!.target))
    }
   }catch(e){for(const item of items)if(item.job.state==='queued'||item.job.state==='running'){item.job.state=controller.signal.aborted?'cancelled':'failed';item.job.phase='finished';item.job.error=safeMessage(e);item.job.endedAt=Date.now()}}
   finally{context.busy=false}
  })()
  return structuredClone(items.map(item=>item.job))
 }
 private async execute(active:Active,signal:AbortSignal,sourceConfig:ConnectionConfig,targetConfig:ConnectionConfig):Promise<CompareOutcome>{
  const {job}=active,request=job.request
  let s:MigrationEndpoint|undefined,t:MigrationEndpoint|undefined
  let state:CompareOutcome['state']='completed',error:string|undefined
  try{
   active.ledger=await CompareLedger.create()
   requireActive(signal)
   s=await openEndpoint(sourceConfig,signal,this.sqliteFactory,this.sqliteModulePath)
   t=await openEndpoint(targetConfig,signal,this.sqliteFactory,this.sqliteModulePath)
   if(scope(s.identity,request.source)===scope(t.identity,request.target))throw failure('源与目标不能是同一对象')
   await s.startSourceSnapshot();await t.startSourceSnapshot()
   let from:AsyncIterable<CompareRecord>,to:AsyncIterable<CompareRecord>,a:SchemaObject|undefined,b:SchemaObject|undefined,columns:string[]=[]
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
     const selected=columnsFor(s.kind,a!,b!,request);job.keys=selected.keys;columns=selected.columns
     from=ordinaryRows(s,request.source,columns,job.keys);to=ordinaryRows(t,request.target,columns,job.keys)
    }
   }
   const writable=s.kind==='redis'||s.kind==='mongodb'||isSQL(s)&&isSQL(t)&&sameKeyList(primaryKeys(a,s.kind),job.keys)&&sameKeyList(primaryKeys(b,t.kind),job.keys)&&!b?.triggerNames.length&&!b?.shape?.foreignKeys?.length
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
   active.meta={sourceIdentity:s.identity,targetIdentity:t.identity,sourceConfig:hashConfig(sourceConfig),targetConfig:hashConfig(targetConfig),source:a,target:b,columns,keys:job.keys,writable,reason:writable?undefined:s.kind==='clickhouse'?'ClickHouse 缺少原子行级冲突校验，仅导出审核计划':'自动同步需要匹配的实际主键及普通目标结构'}
   requireActive(signal)
  }catch(e){state=signal.aborted?'cancelled':'failed';error=safeMessage(e)}
  finally{
   const closed=await Promise.allSettled([s?.close(),t?.close()])
   if(state==='completed'){
    if(signal.aborted){state='cancelled';error='CANCELLED: 已取消操作'}
    else if(closed.some(x=>x.status==='rejected')){state='failed';error='DATA_COMPARE: 比较连接清理失败'}
   }
   if(state!=='completed'){
    await active.ledger?.close().catch(()=>{})
    active.ledger=undefined;active.meta=undefined
   }
  }
  return {state,error,phase:'finished',endedAt:Date.now()}
 }
 list(owner:number){return structuredClone(this.owners.get(owner)?.items.map(x=>x.job)||[])}
 status(owner:number,id:unknown){return structuredClone(this.checked(owner,id).job)}
 page(owner:number,id:unknown,filter:CompareFilter,offset:number,limit:number){return this.completed(owner,id).ledger.page(filter,offset,limit)}
 detail(owner:number,id:unknown,recordId:number){return this.completed(owner,id).ledger.detail(recordId)}
 cancel(owner:number,id:unknown){const item=this.checked(owner,id);if(item.job.state==='running'||item.job.state==='queued')this.owners.get(owner)!.controller.abort()}
 prepare(owner:number,input:unknown):SyncPlan{
  const context=this.owners.get(owner)
  if(!context||context.busy||context.closing)throw syncError('比较尚未完成')
  const {selections}=normalizeSyncRequest(input),items=selections.map(sel=>this.completed(owner,sel.comparisonId))
  if(items.some(item=>item.consumed))throw syncError()
  let counts=newCompareCounts()
  const entries:SyncPlanEntry[]=items.map((item,i)=>{
   const sel=selections[i]!,n=item.ledger.selection(sel.kinds,sel.ids)
   counts=addCounts(counts,n)
   return {comparisonId:item.job.id,request:item.job.request,kind:item.job.kind,counts:n,writable:item.meta.writable,reason:item.meta.reason}
  })
  if(!totalOf(counts)||entries.some(e=>!totalOf(e.counts)))throw syncError('差异选择无效')
  // Prevent two entries from mutating the same physical target or a source
  // of another entry. Redis scopes are whole databases (pattern overlap).
  const targets=items.map(x=>scope(x.meta.targetIdentity,x.job.request.target)),sources=items.map(x=>scope(x.meta.sourceIdentity,x.job.request.source))
  if(new Set(targets).size!==targets.length||targets.some(t=>sources.includes(t)))throw syncError('批量计划存在重叠的源与目标对象')
  const plan={id:randomUUID(),createdAt:Date.now(),expiresAt:Date.now()+10*60_000,entries,counts,writable:entries.every(e=>e.writable)}
  context.plan={plan,selections,items}
  return structuredClone(plan)
 }
 private planned(owner:number,id:unknown){
  const context=this.owners.get(owner),item=context?.plan
  if(!context||context.closing||context.busy||!item||item.plan.id!==id||item.plan.expiresAt<=Date.now()||item.items.some(x=>x.consumed))throw syncError()
  return {context,item}
 }
 confirmation(owner:number,id:unknown){
  const {item}=this.planned(owner,id)
  if(!item.plan.writable)throw syncError('包含仅供人工审核的对象')
  return structuredClone(item.plan)
 }
 /** Invoke only after the native confirmation in main. */
 apply(owner:number,id:unknown):SyncJob{
  const {context,item}=this.planned(owner,id)
  if(!item.plan.writable)throw syncError('包含仅供人工审核的对象')
  const locks=item.items.map(x=>scope(x.meta!.targetIdentity,x.job.request.target))
  if(locks.some(k=>this.targetLocks.has(k)))throw syncError('目标对象已有同步任务')
  for(const k of locks)this.targetLocks.add(k)
  const job:SyncJob={id:randomUUID(),planId:item.plan.id,state:'running',startedAt:Date.now(),total:totalOf(item.plan.counts),committed:0,pending:0,objects:item.items.map(x=>({comparisonId:x.job.id,request:x.job.request,state:'queued',committed:0,pending:0}))}
  context.plan=undefined;context.sync=job;context.controller=new AbortController();context.busy=true;context.syncActive=true
  for(const x of item.items)x.consumed=true
  context.done=(async()=>{
   try{
    await this.history?.put(job)
    for(const [i,x] of item.items.entries()){
     requireActive(context.controller.signal)
     const result=job.objects[i]!;result.state='running'
     await this.history?.put(job)
     await this.applyObject(x,item.selections[i]!,result,job,context.controller.signal)
     await this.history?.put(job)
     if((result as SyncObjectResult).state!=='completed')break
    }
    const bad=job.objects.find(v=>v.state!=='completed'&&v.state!=='queued')
    job.state=bad?.state==='uncertain'?'uncertain':bad?job.committed?'partial':bad.state==='cancelled'?'cancelled':'failed':'completed'
    if(bad)job.error=bad.error
   }catch(e){job.error=safeMessage(e);job.state=job.objects.some(x=>x.state==='uncertain')?'uncertain':job.committed?'partial':context.controller.signal.aborted?'cancelled':'failed'}
   finally{
    for(const result of job.objects)if(result.state==='queued'||result.state==='running')result.state=result.state==='queued'?'cancelled':job.state==='uncertain'?'uncertain':job.state==='cancelled'?'cancelled':'failed'
    job.pending=job.objects.reduce((n,x)=>n+x.pending,0);job.endedAt=Date.now()
    try{await this.history?.put(job)}catch{job.error='DATA_SYNC: 同步历史保存失败，请重新比较'}
    for(const k of locks)this.targetLocks.delete(k)
    context.syncActive=false;context.busy=false
   }
  })()
  return structuredClone(job)
 }
 private async applyObject(item:Active,selection:CompareSelection,result:SyncObjectResult,job:SyncJob,signal:AbortSignal){
  const meta=item.meta!,req=item.job.request,ledger=item.ledger!,from=req.source,to=req.target
  let s:MigrationEndpoint|undefined,t:MigrationEndpoint|undefined,transaction=false,uncertain=false,read=0,recordId:number|undefined
  const before=()=>{requireActive(signal);uncertain=true;result.pending=1;job.pending=1}
  const settled=(committed:boolean)=>{uncertain=false;result.pending=0;job.pending=0;if(committed){result.committed++;job.committed++}}
  try{
   const configs=this.configs(req)
   if(meta.sourceConfig!==hashConfig(configs.source)||meta.targetConfig!==hashConfig(configs.target))throw syncError()
   s=await openEndpoint(configs.source,signal,this.sqliteFactory,this.sqliteModulePath);t=await openEndpoint(configs.target,signal,this.sqliteFactory,this.sqliteModulePath)
   if(s.identity!==meta.sourceIdentity||t.identity!==meta.targetIdentity)throw syncError()
   await s.startSourceSnapshot()
   const checkSchema=async(endpoint:MigrationEndpoint,loc:CompareLocation,expected?:SchemaObject)=>{
    if(expected&&shapeKey((await endpoint.schema(loc.database,[loc.entity!])).objects[0])!==shapeKey(expected))throw syncError()
   }
   await checkSchema(s,from,meta.source);await checkSchema(t,to,meta.target)
   if(isSQL(s)&&isSQL(t)){
    transaction=true
    await t.syncBegin(to.database,to.entity!,meta.target!,meta.keys)
    for await(const diff of ledger.selected(selection.kinds,selection.ids,signal)){
     recordId=diff.id;const reference=(diff.source||diff.target)!
     const current=await s.syncRead(from.database,from.entity!,meta.columns,meta.keys,reference.key)
     if(!sameRecord(current,diff.source))throw conflict()
     await t.syncChange(to.database,to.entity!,meta.columns,meta.keys,diff)
     result.pending++;job.pending=result.pending
    }
    requireActive(signal)
    await checkSchema(s,from,meta.source)
    // A separate SQLite reader on the same file must release its read
    // transaction before the target can commit its reserved write lock.
    await s.close();s=undefined
    uncertain=true;await t.syncCommit();uncertain=false;transaction=false
    result.committed=result.pending;job.committed+=result.pending;result.pending=0;job.pending=0
   }else if(s instanceof MongoMigrationEndpoint&&t instanceof MongoMigrationEndpoint||s instanceof RedisMigrationEndpoint&&t instanceof RedisMigrationEndpoint){
    // Before any standalone MongoDB write, validate every selected document
    // against the supported atomic predicate grammar. Unsupported documents
    // remain export-only rather than causing a predictable late partial write.
    if(s instanceof MongoMigrationEndpoint){
     for await(const diff of ledger.selected(selection.kinds,selection.ids,signal)){
      recordId=diff.id
      if(diff.source)bsonExactFilter(bsonDocument(diff.source))
      if(diff.target)bsonExactFilter(bsonDocument(diff.target))
     }
    }
    for await(const diff of ledger.selected(selection.kinds,selection.ids,signal)){
     recordId=diff.id
     const reference=(diff.source||diff.target)!
     if(s instanceof MongoMigrationEndpoint&&t instanceof MongoMigrationEndpoint){
      // Check the collection UUID/options before each write. Standalone Mongo
      // cannot lock out concurrent external DDL across the CAS command.
      await checkSchema(s,from,meta.source);await checkSchema(t,to,meta.target)
      if(!sameRecord(await s.syncRead(from.database,from.entity!,reference),diff.source))throw conflict()
      await t.syncChange(to.database,to.entity!,diff,before,settled)
     }else if(s instanceof RedisMigrationEndpoint&&t instanceof RedisMigrationEndpoint){
      if(!sameRedisRecord(await s.syncRead(from.database,reference),diff.source))throw conflict()
      await t.syncChange(to.database,diff,before,settled)
     }
     if(++read%100===0)await this.history?.put(job)
    }
   }else throw syncError('包含仅供人工审核的对象')
   result.state='completed'
  }catch(e){
   if(transaction&&!uncertain){
    if(t&&isSQL(t))await t.syncRollback().catch(()=>{})
    result.pending=0;job.pending=0
   }
   result.state=uncertain?'uncertain':result.committed?'partial':signal.aborted?'cancelled':'failed';result.error=safeMessage(e)
   if(result.error.startsWith('DATA_SYNC_CONFLICT:'))result.conflictId=recordId
  }finally{await Promise.allSettled([s?.close(),t?.close()])}
 }
 syncStatus(owner:number,id:unknown){
  const context=this.owners.get(owner),job=context?.sync
  if(!job||job.id!==id)throw syncError('同步任务不存在')
  return structuredClone(context?.syncActive?{...job,state:'running' as const}:job)
 }
 cancelSync(owner:number,id:unknown){const job=this.syncStatus(owner,id);if(job.state==='running')this.owners.get(owner)!.controller.abort()}
 syncHistory(){return this.history?.list()||[]}
 removeSyncHistory(id:unknown){return this.history?.remove(id)}
 async exportPlan(owner:number,id:unknown,destination:string){
  const {context,item}=this.planned(owner,id)
  context.busy=true;context.controller=new AbortController()
  const signal=context.controller.signal
  const work=(async()=>{
   const dir=await mkdtemp(join(dirname(destination),'.dbex-diff-')),path=join(dir,'diff.jsonl')
   try{
    const file=await open(path,'wx',0o600)
    try{
     await file.writeFile(JSON.stringify({version:1,type:'DBEX_COMPARE_REVIEW',plan:item.plan})+'\n')
     for(const [i,x] of item.items.entries()){
      const sel=item.selections[i]!
      for await(const diff of x.ledger!.selected(sel.kinds,sel.ids,signal)){
       requireActive(signal)
       await file.writeFile(JSON.stringify({comparisonId:x.job.id,...diff,operation:diff.kind==='source-only'?'insert':diff.kind==='changed'?'update':'delete'})+'\n')
      }
     }
    }finally{await file.close()}
    await publishNewFile(path,destination,signal)
   }finally{await rm(dir,{recursive:true,force:true})}
  })()
  context.done=work.catch(()=>{}).finally(()=>{context.busy=false})
  try{await work;return true}finally{await context.done}
 }
 async closeOwner(owner:number){
  const context=this.owners.get(owner)
  if(!context)return
  context.closing=true;context.controller.abort();await context.done.catch(()=>{});await Promise.allSettled(context.items.map(v=>v.ledger?.close()))
  if(this.owners.get(owner)===context)this.owners.delete(owner)
 }
 async closeAll(){await Promise.allSettled([...this.owners.keys()].map(owner=>this.closeOwner(owner)))}
}

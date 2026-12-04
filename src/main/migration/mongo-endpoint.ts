import {BSON,type MongoClient,type Document,type IndexDescription,type CollectionInfo} from 'mongodb'
import type {ConnectionConfig} from '../../shared/types'
import type {MigrationCatalog,MigrationMode,MigrationStep,MigrationCopyOptions} from '../../shared/migration'
import {migrationName} from '../../shared/migration'
import {validateManagedCollection,validateDatabaseName,protectedDatabase} from '../../shared/database-admin'
import {validateConnection} from '../connections/validation'
import {createTransport,type ConnectionTransport} from '../connections/transport'
import {openMongoClient} from '../connections/mongo-client'
import {loadConnectionTls} from '../connections/tls-material'
import type {SchemaObject,SchemaSnapshot} from './mysql-schema'
import {parseEjson,validateReadDocument} from '../operations/mongodb'
import {plainObject} from '../operations/common'
import type {DataFilePolicy} from '../../shared/file-transfer'
import {mongoMigrationFilter} from './mongo-condition'
import {bsonRecord,bsonDocument,bsonExactFilter,sameRecord,conflict,syncError,type SyncDifference,type StoredCompareRecord} from '../data-compare/sync-record'
import {checkedSnapshot,limitObjectNames,requireActive,reviewStep,type MigrationEndpoint,type CopyCallbacks} from './endpoint'
type SimpleIndex={name:string;key:[string,number][];unique:boolean}
type MongoShape={safe:boolean;ordinary?:boolean;indexes:SimpleIndex[];createOptions?:string;createIndexes?:string;uuid?:string}
export function mongoDocumentCollection(object?:SchemaObject){const info=shape(object);return !!object&&object.type==='collection'&&(info?.ordinary??info?.safe)===true}
const shape=(o:SchemaObject|undefined)=>o?.details as MongoShape|undefined
const equivalent=(a:MongoShape,b:MongoShape)=>JSON.stringify(a.indexes)===JSON.stringify(b.indexes)&&a.createOptions===b.createOptions&&a.createIndexes===b.createIndexes
function simpleIndex(index:Document):SimpleIndex|undefined{
 if(typeof index.name!=='string'||!index.key||typeof index.key!=='object'||Object.keys(index).some(k=>!['v','key','name','unique','ns'].includes(k)))return
 const key=Object.entries(index.key)
 if(!key.length||key.some(([k,v])=>k.startsWith('$')||k.includes('\0')||![1,-1].includes(v as number)))return
 return {name:migrationName(index.name),key:key as [string,number][],unique:index.unique===true||index.name==='_id_'}
}
// Copy recognized user-facing options only, never forward server-owned metadata.
const collectionOptionKeys=new Set(['validator','validationLevel','validationAction','collation','capped','size','max','changeStreamPreAndPostImages'])
const indexOptionKeys=new Set(['unique','sparse','expireAfterSeconds','partialFilterExpression','collation','hidden','weights','default_language','language_override','textIndexVersion','2dsphereIndexVersion','bits','min','max','bucketSize','wildcardProjection'])
function copyCollectionOptions(options:Document):string|undefined{
 if(Object.keys(options).some(k=>!collectionOptionKeys.has(k)))return
 const copy={...options};if(copy.collation&&typeof copy.collation==='object'){const {version,...collation}=copy.collation;copy.collation=collation}
 return BSON.EJSON.stringify(copy,{relaxed:false})
}
function copyIndex(index:Document):Document|undefined{
 if(index.name==='_id_')return {}
 if(typeof index.name!=='string'||!index.key||typeof index.key!=='object'||Object.keys(index).some(k=>!['v','key','name','ns','background'].includes(k)&&!indexOptionKeys.has(k)))return
 const key:Document=Object.create(null)
 for(const [field,value] of Object.entries(index.key)){
  if(field==='_ftsx')continue
  if(field==='_fts'&&value==='text'){
   if(!index.weights||typeof index.weights!=='object')return
   for(const name of Object.keys(index.weights))key[name]='text'
  }else if([1,-1,'hashed','2dsphere','2d','text'].includes(value as never))key[field]=value
  else return
 }
 if(!Object.keys(key).length)return
 const spec:Document={name:index.name,key}
 for(const k of indexOptionKeys)if(Object.hasOwn(index,k))spec[k]=index[k]
 if(spec.collation&&typeof spec.collation==='object'){const {version,...collation}=spec.collation;spec.collation=collation}
 return spec
}
function planPair(a:SchemaObject|undefined,b:SchemaObject|undefined,mode:MigrationMode,step:MigrationStep){
 if(!a)return {...step,action:'target-only' as const,changes:['TARGET ONLY OBJECT']}
 const x=shape(a),y=shape(b)
 if(!mongoDocumentCollection(a)||b&&!mongoDocumentCollection(b))return {...step,changes:['SPECIAL OBJECT / CONSTRAINT / TRIGGER — MANUAL REVIEW']}
 if(!b){
  if(mode==='data')return {...step,action:'create' as const,changes:['CREATE TARGET COLLECTION','COPY DOCUMENTS ONLY'],executable:true,transfer:true}
  if(!x?.safe&&(x?.createOptions===undefined||x.createIndexes===undefined))return {...step,changes:['UNSUPPORTED DEFINITION — MANUAL REVIEW']}
  return {...step,action:'create' as const,changes:['MISSING TARGET OBJECT'],executable:true,transfer:mode==='structure-data'}
 }
 if(!x||!y)return step
 if(mode==='data')return {...step,action:'copy' as const,changes:['COPY DOCUMENTS ONLY','APPEND DATA — STOP ON CONFLICT'],executable:true,transfer:true}
 if((x.safe&&y.safe||x.createOptions!==undefined&&y.createOptions!==undefined)&&equivalent(x,y))return mode==='schema'?{...step,action:'same' as const}:{...step,action:'copy' as const,changes:['APPEND DATA — STOP ON CONFLICT'],executable:true,transfer:true}
 if(!x.safe||!y.safe)return {...step,changes:['CONSTRAINTS / SPECIAL DEFINITION']}
 const additions=x.indexes.filter(i=>!y.indexes.some(j=>j.name===i.name)),sameExisting=y.indexes.every(j=>x.indexes.some(i=>JSON.stringify(i)===JSON.stringify(j)))
 if(!sameExisting||additions.some(i=>i.unique))return {...step,changes:['CONSTRAINTS / SPECIAL DEFINITION']}
 return {...step,action:'alter' as const,changes:additions.map(i=>'ADD INDEX '+i.name),executable:additions.length>0,transfer:mode==='structure-data'&&additions.length>0}
}
export function planMongoMigration(source:SchemaSnapshot,target:SchemaSnapshot,mode:MigrationMode){
 const a=new Map(source.objects.map(o=>[o.name,o])),b=new Map(target.objects.map(o=>[o.name,o]))
 return [...new Set([...a.keys(),...b.keys()])].sort().map((name,i)=>planPair(a.get(name),b.get(name),mode,reviewStep(name,i)))
}
export class MongoMigrationEndpoint implements MigrationEndpoint{
 readonly kind='mongodb' as const
 private constructor(private client:MongoClient,private transport:ConnectionTransport,private signal:AbortSignal,readonly identity:string){
  signal.addEventListener('abort',this.stop,{once:true})
 }
 private stop=()=>{void this.client.close(true).catch(()=>{});void this.transport.close().catch(()=>{})}
 static async open(input:ConnectionConfig,signal:AbortSignal){
  const config=validateConnection(input)
  if(config.kind!=='mongodb')throw new Error('MIGRATION_UNSUPPORTED: 当前数据库类型尚不支持此操作')
  requireActive(signal)
  const transport=await createTransport({ssh:config.ssh,proxy:config.proxy,timeoutMs:config.connectTimeoutMs})
  let client:MongoClient|undefined
  const stop=()=>{void client?.close(true).catch(()=>{});void transport.close().catch(()=>{})}
  signal.addEventListener('abort',stop,{once:true})
  try{
   client=await openMongoClient(config,transport,await loadConnectionTls(config))
   const hello=await client.db('admin').command({hello:1},{signal,timeoutMS:15000})
   if(!hello.isWritablePrimary&&hello.msg!=='isdbgrid')throw Error('MIGRATION_UNSUPPORTED: MongoDB 连接必须能访问可写主节点')
   let identity:string
   if(hello.setName){
    const hosts=[...new Set([...(hello.hosts||[]),...(hello.passives||[]),...(hello.arbiters||[])].map(String))].sort()
    if(!hosts.length)throw Error('MIGRATION_UNSUPPORTED: 无法识别 MongoDB 副本集')
    identity='replica:'+hello.setName+':'+hosts.join(',')
   }else if(hello.msg==='isdbgrid'){
    const cluster=await client.db('config').collection('version').findOne({}, {projection:{clusterId:1},signal,timeoutMS:5000}).catch(()=>null)
    identity=cluster?.clusterId?'cluster:'+String(cluster.clusterId):'mongos:'+String(hello.topologyVersion?.processId||hello.me||'unknown')
   }else{
    if(!hello.topologyVersion?.processId)throw Error('MIGRATION_UNSUPPORTED: 无法识别 MongoDB 服务端')
    identity='standalone:'+String(hello.topologyVersion.processId)
   }
   const endpoint=new MongoMigrationEndpoint(client,transport,signal,identity)
   requireActive(signal);return endpoint
  }catch(e){stop();throw e}finally{signal.removeEventListener('abort',stop)}
 }
 async close(){this.signal.removeEventListener('abort',this.stop);await this.client.close(true).catch(()=>{});await this.transport.close().catch(()=>{})}
 private options(){return {signal:this.signal,timeoutMS:30000}}
 private async databases(){const result=await this.client.db('admin').admin().listDatabases({nameOnly:true,authorizedDatabases:true,...this.options()});if(result.databases.length>500)throw new Error('MIGRATION_LIMIT: 数据库对象数量超出本阶段上限');return result.databases.map(x=>x.name).filter(n=>!protectedDatabase('mongodb',n)).sort()}
 private async collections(database:string,names?:string[]){
  validateDatabaseName('mongodb',database)
  const cursor=this.client.db(database).listCollections(names?{name:{$in:names}}:{},{...this.options(),batchSize:50,nameOnly:false})
  const out:CollectionInfo[]=[]
  try{for await(const c of cursor){if(c.name.startsWith('system.'))continue;out.push(c as CollectionInfo);if(out.length>500)throw new Error('MIGRATION_LIMIT: 数据库对象数量超出本阶段上限')}}catch(e){if((e as {code?:number})?.code!==26)throw e}finally{await cursor.close()}
  return out.sort((a,b)=>a.name.localeCompare(b.name))
 }
 async catalog(database?:string):Promise<MigrationCatalog>{const databases=await this.databases();return {kind:this.kind,databases,...(database?{objects:(await this.collections(database)).map(c=>({name:c.name,type:c.type||'collection',engine:'MongoDB'}))}:{})}}
 async schema(database:string,names?:string[]):Promise<SchemaSnapshot>{
  const list=limitObjectNames(await this.collections(database,names),names),objects:SchemaObject[]=[]
  for(const c of list){
   let ordinary=c.type==='collection'&&c.options?.capped!==true&&!c.options?.clusteredIndex
   try{validateManagedCollection(c.name)}catch{ordinary=false}
   const indexes:SimpleIndex[]=[],nativeIndexes:Document[]=[]
   let safe=ordinary&&!Object.keys(c.options||{}).length,nativeSafe=ordinary
   if(ordinary){
    const cursor=this.client.db(database).collection(c.name).listIndexes({...this.options(),batchSize:50})
    try{for await(const index of cursor){
     const item=simpleIndex(index);if(!item)safe=false;else indexes.push(item)
     const native=copyIndex(index);if(!native)nativeSafe=false;else if(native.name)nativeIndexes.push(native)
     if(indexes.length>100||nativeIndexes.length>100)throw Error('MIGRATION_LIMIT: 数据库对象数量超出本阶段上限')
    }}finally{await cursor.close()}
   }
   const createOptions=ordinary?copyCollectionOptions(c.options||{}):undefined
   const info:MongoShape={ordinary,safe:safe&&indexes.some(i=>i.name==='_id_'),indexes:indexes.sort((a,b)=>a.name.localeCompare(b.name)),...(createOptions!==undefined&&nativeSafe?{createOptions,createIndexes:BSON.EJSON.stringify(nativeIndexes.sort((a,b)=>String(a.name).localeCompare(String(b.name))),{relaxed:false})}:{}),...(c.info?.uuid?{uuid:String(c.info.uuid)}:{})}
   objects.push({name:migrationName(c.name),type:c.type||'collection',engine:'MongoDB',definition:BSON.EJSON.stringify({type:c.type,options:c.options||{},uuid:c.info?.uuid},{relaxed:false}),triggerNames:[],details:info})
  }
  return checkedSnapshot(objects)
 }
 async startSourceSnapshot(){/* Standalone MongoDB does not offer a cross-collection snapshot. */}
 async prepareTarget(){}
 async createMappedCollection(database:string,name:string){
  validateDatabaseName('mongodb',database);validateManagedCollection(name);requireActive(this.signal)
  await this.client.db(database).createCollection(name,{timeoutMS:30000,writeConcern:{w:1}})
 }
 async applyStep(step:MigrationStep,database:string,source:SchemaObject){
  const info=shape(source)
  if(!mongoDocumentCollection(source)||!info)throw Error('MIGRATION_UNSUPPORTED: 当前对象需要人工迁移')
  validateDatabaseName('mongodb',database);validateManagedCollection(source.name);requireActive(this.signal)
  const db=this.client.db(database)
  if(step.action==='create'){
   if(step.changes.includes('COPY DOCUMENTS ONLY')){await this.createMappedCollection(database,source.name);return}
   if(info.createOptions===undefined||info.createIndexes===undefined)throw Error('MIGRATION_UNSUPPORTED: 当前对象需要人工迁移')
   const options=BSON.EJSON.parse(info.createOptions,{relaxed:true})
   await db.createCollection(source.name,{...options,timeoutMS:30000,writeConcern:{w:1}})
   const indexes=BSON.EJSON.parse(info.createIndexes,{relaxed:true}) as IndexDescription[]
   if(indexes.length)await db.collection(source.name).createIndexes(indexes,this.options())
   return
  }
  if(step.action!=='alter'||!info.safe)throw Error('MIGRATION_UNSUPPORTED: 当前对象需要人工迁移')
  const coll=db.collection(source.name,{writeConcern:{w:1}})
  const existing=await coll.listIndexes(this.options()).toArray()
  const indexes:IndexDescription[]=info.indexes.filter(i=>i.name!=='_id_'&&!existing.some(j=>j.name===i.name)).map(i=>({name:i.name,key:Object.fromEntries(i.key),...(i.unique?{unique:true}:{})}))
  if(indexes.some(i=>i.unique))throw Error('MIGRATION_UNSUPPORTED: 当前对象需要人工迁移')
  if(indexes.length)await coll.createIndexes(indexes,this.options())
 }
 async *compareRows(database:string,name:string){
  if(protectedDatabase(this.kind,database))throw Error('DATA_COMPARE: 不允许操作系统数据库')
  const cursor=this.client.db(database).collection(name).find({}, {raw:true,batchSize:32,signal:this.signal,timeoutMS:0})
  try{for await(const raw of cursor){
   requireActive(this.signal)
   if(!Buffer.isBuffer(raw))throw Error('DATA_COMPARE: 无法无损读取 BSON')
   const doc=BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true})
   if(!Object.hasOwn(doc,'_id')||!Buffer.from(BSON.serialize(doc)).equals(raw))throw Error('DATA_COMPARE: 无法无损读取 BSON')
   yield {...bsonRecord(raw),keyBytes:Buffer.from(BSON.serialize({_id:doc._id})),valueBytes:raw}
  }}finally{await cursor.close()}
 }
 async syncRead(database:string,name:string,reference:StoredCompareRecord):Promise<StoredCompareRecord|undefined>{
  const doc=bsonDocument(reference),raw=await this.client.db(database).collection(name).findOne({_id:{$eq:doc._id}},{raw:true,collation:{locale:'simple'},...this.options()})
  if(!raw)return
  if(!Buffer.isBuffer(raw))throw syncError('无法无损读取 BSON')
  return bsonRecord(raw)
 }
 async syncChange(database:string,name:string,difference:SyncDifference,before:()=>void,settled:(committed:boolean)=>void){
  const reference=(difference.source||difference.target)!,current=await this.syncRead(database,name,reference)
  if(!sameRecord(current,difference.target))throw conflict()
  const coll=this.client.db(database).collection<Document&{_id:unknown}>(name)
  const next=difference.source?bsonDocument(difference.source):undefined,old=difference.target?bsonDocument(difference.target):undefined
  if(next){bsonExactFilter(next);validateReadDocument(next)}
  const filter=old?bsonExactFilter(old):undefined
  requireActive(this.signal)
  before()
  try{
   if(difference.kind==='source-only'){
    const r=await coll.insertOne(next as Document&{_id:unknown},{writeConcern:{w:1},...this.options()});if(!r.acknowledged)throw syncError('写入结果不确定')
   }else if(difference.kind==='target-only'){
    const r=await coll.deleteOne(filter!,{collation:{locale:'simple'},writeConcern:{w:1},...this.options()});if(!r.acknowledged)throw syncError('写入结果不确定');if(r.deletedCount!==1){settled(false);throw conflict()}
   }else{
    const r=await coll.replaceOne(filter!,next!,{collation:{locale:'simple'},upsert:false,writeConcern:{w:1},...this.options()});if(!r.acknowledged)throw syncError('写入结果不确定');if(r.matchedCount!==1){settled(false);throw conflict()}
   }
  }catch(e){if((e as {code?:number})?.code===11000){settled(false);throw conflict()}throw e}
  settled(true)
 }
 async *fileRows(database:string,name:string,selected?:string[],filterText?:string){
  if(protectedDatabase(this.kind,database))throw new Error('FILE_TRANSFER: 不允许操作系统数据库')
  const list=await this.collections(database,[name])
  if(!list.some(c=>c.name===name))throw new Error('FILE_TRANSFER: 对象不存在')
  const filter=plainObject(parseEjson(filterText||'{}','Filter'),'Filter');validateReadDocument(filter)
  const projection=selected?Object.fromEntries([...selected.map(c=>[c,1]),...(!selected.includes('_id')?[['_id',0]]:[])]):undefined
  // Field selection in the wizard is deliberately top-level, not an
  // arbitrary expression/projection sent by the renderer.
  if(selected?.some(c=>c.startsWith('$')||c.includes('.')))throw new Error('FILE_TRANSFER: 字段映射无效')
  const cursor=this.client.db(database).collection(name).find(filter,{raw:true,batchSize:32,signal:this.signal,timeoutMS:0,projection})
  try{for await(const raw of cursor){
   requireActive(this.signal)
   if(!Buffer.isBuffer(raw))throw new Error('FILE_TRANSFER: 无法无损读取 BSON')
   const doc=BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true})
   if(!Buffer.from(BSON.serialize(doc)).equals(raw))throw new Error('FILE_TRANSFER: 无法无损读取 BSON')
   yield JSON.parse(BSON.EJSON.stringify(doc,{relaxed:false})) as Record<string,unknown>
  }}finally{await cursor.close()}
 }
 async fileWrite(database:string,name:string,policy:DataFilePolicy,records:AsyncIterable<Record<string,unknown>>,beforeCommit:()=>void,committed:(n:number)=>void,allowEmpty=false){
  validateManagedCollection(name)
  if(protectedDatabase(this.kind,database)||policy==='replace')throw new Error('FILE_TRANSFER: 不支持此数据库或操作')
  const object=(await this.schema(database,[name])).objects[0]
  if(!mongoDocumentCollection(object))throw new Error('FILE_TRANSFER: 目标结构需要人工审核')
  const collection=this.client.db(database).collection<Document&{_id:unknown}>(name)
  let batch:Document[]=[],bytes=0,total=0
  const flush=async()=>{
   if(!batch.length)return
   requireActive(this.signal);beforeCommit()
   if(policy==='upsert'){
    const result=await collection.bulkWrite(batch.map(doc=>({replaceOne:{filter:{_id:{$eq:doc._id}},replacement:doc,upsert:true}})),{ordered:true,writeConcern:{w:1},timeoutMS:30000})
    if(result.matchedCount+result.upsertedCount!==batch.length)throw new Error('FILE_TRANSFER: 写入结果或警告与预期不一致')
   }else{
    const result=await collection.insertMany(batch as (Document&{_id:unknown})[],{ordered:true,writeConcern:{w:1},...this.options()})
    if(!result.acknowledged||result.insertedCount!==batch.length)throw new Error('FILE_TRANSFER: 写入结果或警告与预期不一致')
   }
   total+=batch.length;committed(batch.length);batch=[];bytes=0
  }
  for await(const row of records){
   requireActive(this.signal)
   const doc=plainObject(BSON.EJSON.parse(JSON.stringify(row),{relaxed:false}),'Document')
   validateReadDocument(doc)
   if(policy==='upsert'&&!Object.hasOwn(doc,'_id'))throw new Error('FILE_TRANSFER: 插入更新需要映射全部主键')
   const size=BSON.serialize(doc).length
   if(size>16*1024*1024)throw new Error('FILE_TRANSFER: 单条文件记录过大')
   if(batch.length&&(batch.length>=100||bytes+size>4*1024*1024))await flush()
   batch.push(doc);bytes+=size
  }
  await flush()
  if(!total&&!allowEmpty)throw new Error('FILE_TRANSFER: 没有可导入的记录')
 }
 async copyFrom(source:MigrationEndpoint,sourceDb:string,targetDb:string,object:SchemaObject,options:MigrationCopyOptions,...[read,pending,commitStart,committed]:CopyCallbacks){
  if(!(source instanceof MongoMigrationEndpoint))throw new Error('MIGRATION_UNSUPPORTED: 当前数据库类型尚不支持此操作')
  const actual=(await source.schema(sourceDb,[object.name])).objects[0],target=(await this.schema(targetDb,[object.name])).objects[0]
  if(!mongoDocumentCollection(actual)||!mongoDocumentCollection(target)||actual?.definition!==object.definition||shape(actual)?.uuid&&shape(actual)?.uuid===shape(target)?.uuid)throw new Error('MIGRATION_STALE: 结构已变化，请重新比较')
  const cursor=source.client.db(sourceDb).collection(object.name).find(mongoMigrationFilter(options.condition), {raw:true,batchSize:32,signal:this.signal,timeoutMS:0})
  let docs:Document[]=[],bytes=0
  const flush=async()=>{if(!docs.length)return;requireActive(this.signal);pending(docs.length);commitStart()
   const coll=this.client.db(targetDb).collection<Document & {_id:unknown}>(object.name)
   if(options.policy==='upsert'){
    const result=await coll.bulkWrite(docs.map(doc=>({replaceOne:{filter:{_id:{$eq:doc._id}},replacement:doc,upsert:true}})),{ordered:true,writeConcern:{w:1},timeoutMS:30000})
    if(result.matchedCount+result.upsertedCount!==docs.length)throw new Error('MIGRATION_WRITE: 写入结果与预期不一致，已停止')
   }else if(options.policy==='append'){
    const result=await coll.insertMany(docs as (Document & {_id:unknown})[],{ordered:true,writeConcern:{w:1},...this.options()})
    if(!result.acknowledged||result.insertedCount!==docs.length)throw new Error('MIGRATION_WRITE: 写入结果与预期不一致，已停止')
   }else throw new Error('MIGRATION_INPUT: 迁移参数无效')
   committed(docs.length);docs=[];bytes=0
  }
  try{for await(const raw of cursor){
   requireActive(this.signal)
   if(!Buffer.isBuffer(raw)||raw.length>16*1024*1024)throw new Error('MIGRATION_LIMIT: 单行数据超过传输批次限制')
   if(docs.length&&(docs.length>=100||bytes+raw.length>4*1024*1024))await flush()
   const doc=BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true})
   if(!Object.hasOwn(doc,'_id')||!Buffer.from(BSON.serialize(doc)).equals(raw))throw new Error('MIGRATION_TYPE: 无法无损传输该字段值')
   docs.push(doc);bytes+=raw.length;read(1,raw.length)
  }await flush()}finally{await cursor.close()}
 }
}

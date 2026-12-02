import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {SessionManager} from '../src/main/connections/manager'
import {newConnectionConfig} from '../src/shared/connection-form'
import {newTableColumn,type TableColumnDraft} from '../src/shared/table-designer'
import {compileDesignChanges,type TableChange,type ExtendedTableDraft,type TableDesignSnapshot} from '../src/shared/object-design'
import {newCollectionSettings} from '../src/shared/collection-design'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openClickHouseClients} from '../src/main/connections/clickhouse-client'
import type {DatabaseKind,ConnectionConfig,DatabaseOperation,RedisValueType} from '../src/shared/types'
const kind=(process.env.DBEX_M11_ENGINE||'sqlite') as DatabaseKind,local=process.env.DBEX_DESIGN_LOCAL_FIXTURE==='1'
const port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR
if(!['sqlite','mysql','mariadb','mongodb','clickhouse','redis'].includes(kind)||kind!=='sqlite'&&(!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD)))throw Error('Explicit disposable loopback fixture required')
const dir=await mkdtemp(join(tmpdir(),'dbex-object-design-')),file=join(dir,'fixture.sqlite')
if(kind==='sqlite'){const seed=new DatabaseSync(file);seed.close()}
const config:ConnectionConfig={...newConnectionConfig(kind),name:'Object design fixture',host:'127.0.0.1',port:kind==='sqlite'?0:port,username:process.env.DBEX_M11_USERNAME||(kind==='redis'?'default':kind==='mongodb'||kind==='clickhouse'?(local?'':'dbex'):'root'),password:process.env.DBEX_M11_PASSWORD||'',...(kind==='sqlite'?{filePath:file}:{}),...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const manager=new SessionManager(undefined,resolve('dist-electron/sqlite-worker.cjs'))
const database=kind==='sqlite'?'main':'dbex_design_'+randomBytes(6).toString('hex')
let cleanup:()=>Promise<unknown>=async()=>{}
try{
 const session=await manager.connect(config)
 const execute=(op:DatabaseOperation)=>manager.execute(session.id,op)
 if(kind==='mongodb'){
  const settings={...newCollectionSettings(),validator:JSON.stringify({$jsonSchema:{bsonType:'object',required:['name'],properties:{name:{bsonType:'string'}}}})}
  await assert.rejects(execute({action:'mongo.createCollection',database,entity:'items',settings,confirmed:true}),/READ_ONLY/)
  await manager.setWriteAccess(session.id,true)
  await execute({action:'mongo.createCollection',database,entity:'items',settings,confirmed:true});cleanup=()=>execute({action:'mongo.dropDatabase',database,confirmed:true})
  await execute({action:'mongo.insert',database,entity:'items',documents:['{"name":"original"}'],confirmed:true})
  await assert.rejects(execute({action:'mongo.insert',database,entity:'items',documents:['{"name":1}'],confirmed:true}))
  const baseline=(await execute({action:'mongo.collectionDesign',database,entity:'items'})).collectionDesign!
  assert(baseline.writable);assert.match(baseline.settings.validator,/\$jsonSchema/)
  await execute({action:'mongo.alterCollection',database,entity:'items',baseline,settings:baseline.settings,confirmed:true})
  const unchanged=(await execute({action:'mongo.collectionDesign',database,entity:'items'})).collectionDesign!
  assert.equal(unchanged.revision,baseline.revision)
  await execute({action:'mongo.alterCollection',database,entity:'items',baseline:unchanged,settings:{...unchanged.settings,validationAction:'warn'},confirmed:true})
  const changed=(await execute({action:'mongo.collectionDesign',database,entity:'items'})).collectionDesign!
  assert.equal(changed.settings.validator,baseline.settings.validator)
  assert.equal(changed.settings.validationLevel,baseline.settings.validationLevel)
  assert.equal(changed.settings.validationAction,'warn')
  await execute({action:'mongo.alterCollection',database,entity:'items',baseline:changed,settings:{...changed.settings,validationAction:'error'},confirmed:true})
  await execute({action:'mongo.createIndex',database,entity:'items',keys:'{"name":1}',options:'{"name":"name_1","unique":true}',confirmed:true})
  await assert.rejects(execute({action:'mongo.alterCollection',database,entity:'items',baseline,settings:newCollectionSettings(),confirmed:true}),/结构已变化/)
  const fresh=(await execute({action:'mongo.collectionDesign',database,entity:'items'})).collectionDesign!
  assert(fresh.indexes.some(v=>v.includes('name_1')))
  await execute({action:'mongo.alterCollection',database,entity:'items',baseline:fresh,settings:{...newCollectionSettings(),validationAction:'warn'},confirmed:true})
  const after=(await execute({action:'mongo.collectionDesign',database,entity:'items'})).collectionDesign!
  assert.equal(after.settings.validationAction,'warn');assert.equal(JSON.parse(after.settings.validator)&&Object.keys(JSON.parse(after.settings.validator)).length,0)
  assert((await execute({action:'mongo.find',database,entity:'items',limit:10})).documents?.some(d=>d.includes('original')))
  console.log('MongoDB collection validator, native collMod, index metadata, stale revision and preserved documents passed')
 }else if(kind==='redis'){
  await manager.setWriteAccess(session.id,true)
  const types:RedisValueType[]=['string','hash','list','set','zset','stream'],keys=types.map(t=>database+':'+t)
  cleanup=()=>execute({action:'redis.delete',keys:[...keys,database+':renamed'],confirmed:true})
  for(const [i,type] of types.entries()){
   const definition={key:keys[i]!,type,ttl:600,value:'hello',rows:[{field:'f',value:'one',score:'1.25'},{field:'g',value:'two',score:'2'}]}
   await execute({action:'redis.createKey',definition,confirmed:true})
   await assert.rejects(execute({action:'redis.createKey',definition,confirmed:true}),/CONFLICT/)
   const detail=await execute({action:'redis.get',key:definition.key})
   assert.equal(detail.redisType,type);assert(detail.ttl!>0)
   if(type==='string')assert.equal(detail.value,'hello')
  }
  await assert.rejects(execute({action:'redis.designKey',key:keys[0]!,next:keys[1]!,type:'string',confirmed:true}),/CONFLICT/)
  await execute({action:'redis.designKey',key:keys[0]!,next:database+':renamed',type:'string',ttl:-1,confirmed:true})
  const hash=keys[1]!,row={field:'f',value:'updated',score:'0'}
  await execute({action:'redis.editMember',edit:{key:hash,type:'hash',mode:'update',row,original:{field:'f',value:'one'}},confirmed:true})
  await assert.rejects(execute({action:'redis.editMember',edit:{key:hash,type:'hash',mode:'update',row:{...row,value:'lost'},original:{field:'f',value:'one'}},confirmed:true}),/CONFLICT/)
  await assert.rejects(execute({action:'redis.editMember',edit:{key:hash,type:'hash',mode:'add',row},confirmed:true}),/CONFLICT/)
  assert((await execute({action:'redis.get',key:hash})).rows.some(r=>r.field==='f'&&r.value==='updated'))
  const renamed=await execute({action:'redis.get',key:database+':renamed'})
  assert.equal(renamed.value,'hello');assert.equal(renamed.ttl,-1)
  assert.equal((await execute({action:'redis.get',key:keys[0]!})).redisType,'none')
  console.log('Redis all six native Key types, initial values, TTL, duplicate/rename no-clobber passed')
 }else{
  let commandClient:Awaited<ReturnType<typeof openClickHouseClients>>|undefined
  let rawClickHouse:ReturnType<Awaited<ReturnType<typeof openClickHouseClients>>['make']>|undefined
  if(kind==='clickhouse'){
   const route=await createTransport({ssh:config.ssh}),tls=await loadConnectionTls(config),pool=await openClickHouseClients(config,route,tls),client=pool.make('default',30000)
   commandClient=pool;rawClickHouse=client;cleanup=async()=>{try{await client.command({query:'DROP DATABASE IF EXISTS '+database+' SYNC'})}finally{await pool.close();await route.close()}}
   await client.command({query:'CREATE DATABASE '+database})
  }
  await manager.setWriteAccess(session.id,true)
  if(kind==='mysql'||kind==='mariadb'){
   await execute({action:'mysql.createDatabase',database,confirmed:true})
   cleanup=()=>execute({action:'mysql.dropDatabase',database,confirmed:true})
  }
  const action=kind==='clickhouse'?'clickhouse.createTable':'mysql.createTable',readAction=kind==='clickhouse'?'clickhouse.tableDesign':'mysql.tableDesign',alterAction=kind==='clickhouse'?'clickhouse.alterTable':'mysql.alterTable'
  const baseId=newTableColumn(kind,'id',true),note={...newTableColumn(kind,'note'),type:kind==='sqlite'?'TEXT':kind==='clickhouse'?'String':'VARCHAR',parameters:kind==='mysql'||kind==='mariadb'?'32':'',defaultMode:'literal' as const,defaultValue:'initial'}
  const parent={name:'parent',columns:[{...baseId,autoIncrement:false}]}
  if(kind!=='clickhouse')await execute({action,database,definition:parent,confirmed:true})
  const reference={...newTableColumn(kind,'parent_id'),type:baseId.type,nullable:true,autoIncrement:false}
  const definition:ExtendedTableDraft={name:'items',columns:[baseId,note,reference],indexes:[{name:'note_idx',columns:[{name:'note',direction:'ASC'}],unique:false,...(kind==='clickhouse'?{method:'minmax',granularity:4}:{})}],...(kind==='clickhouse'?{engine:'MergeTree',partitionColumns:['id']}:{}),...(kind!=='clickhouse'?{foreignKeys:[{name:'parent_fk',columns:['parent_id'],parent:'parent',parentColumns:['id'],onDelete:'RESTRICT',onUpdate:'CASCADE'}]}:{})}
  await execute({action,database,definition,confirmed:true})
  if(kind==='clickhouse')await rawClickHouse!.command({query:'INSERT INTO '+database+".items (id,note,parent_id) VALUES (1,'original',NULL)"})
  else await execute({action:'mysql.query',database,sql:"INSERT INTO items (id,note,parent_id) VALUES (1,'original',NULL)",confirmed:true})
  const baseline=(await execute({action:readAction,database,entity:'items'})).tableDesign!
  assert(baseline.writable);assert(baseline.columns.some(c=>c.name==='note'));assert(baseline.indexes.some(i=>i.name==='note_idx'))
  if(kind!=='clickhouse')assert(baseline.constraints.some(c=>c.kind==='foreign'))
  const added:TableColumnDraft={...newTableColumn(kind,'added'),type:kind==='sqlite'?'TEXT':kind==='clickhouse'?'String':'VARCHAR',parameters:kind==='mysql'||kind==='mariadb'?'64':'',defaultMode:'literal',defaultValue:'new'}
  const changes:TableChange[]=[{kind:'add-column',column:added}]
  if(kind==='mysql'||kind==='mariadb'){
   const old=baseline.columns.find(c=>c.name==='note')!
   assert(old.draft,JSON.stringify(old))
   changes.push({kind:'modify-column',name:'note',column:{...old.draft,parameters:'64'}})
  }
  changes.push({kind:'add-index',index:{name:'added_idx',columns:[{name:'added',direction:'ASC'}],unique:false,...(kind==='clickhouse'?{method:'minmax',granularity:4}:{})}})
  assert(compileDesignChanges(baseline,changes).length)
  await assert.rejects(execute({action:alterAction,database,entity:'items',baseline,changes}),/CONFIRMATION_REQUIRED/)
  await execute({action:alterAction,database,entity:'items',baseline,changes,confirmed:true})
  await assert.rejects(execute({action:alterAction,database,entity:'items',baseline,changes,confirmed:true}),/结构已变化/)
  const current=(await execute({action:readAction,database,entity:'items'})).tableDesign!
  assert(current.indexes.some(i=>i.name==='added_idx'))
  assert(current.columns.some(c=>c.name==='added'))
  if(kind==='mysql'||kind==='mariadb')assert.match(current.columns.find(c=>c.name==='note')!.type,/varchar\(64\)/i)
  const queryAction=kind==='clickhouse'?'clickhouse.query':'mysql.query'
  const data=await execute({action:queryAction,database,sql:'SELECT id,note,added FROM items'})
  assert.deepEqual({...data.rows[0]},{id:'1',note:'original',added:'new'})
  const dropChanges:TableChange[]=[{kind:'drop-index',name:'added_idx'},{kind:'drop-column',name:'added'}]
  await execute({action:alterAction,database,entity:'items',baseline:current,changes:dropChanges,confirmed:true})
  const after=(await execute({action:readAction,database,entity:'items'})).tableDesign!
  assert(!after.columns.some(c=>c.name==='added'));assert(after.indexes.some(i=>i.name==='note_idx'))
  if(kind!=='clickhouse')assert(after.constraints.some(c=>c.kind==='foreign'))
  assert.equal((await execute({action:queryAction,database,sql:'SELECT note FROM items'})).rows[0]?.note,'original')
  if(kind==='mysql'||kind==='mariadb'){
   await execute({action:'mysql.query',database,sql:'INSERT INTO items (id) VALUES (2)',confirmed:true})
   const check=await execute({action:'mysql.query',database,sql:'SELECT note FROM items WHERE id=2'})
   assert.equal(check.rows[0]?.note,'initial','Native MODIFY must preserve original default')
   const fresh=(await execute({action:readAction,database,entity:'items'})).tableDesign!
   assert(fresh.columns.find(c=>c.name==='note')?.nativeDefinition,'Native declaration required for lossless order change')
   const region={...newTableColumn(kind,'region'),type:'VARCHAR',parameters:'16',nullable:false,defaultMode:'literal' as const,defaultValue:'global'}
   const advanced:TableChange[]=[
    {kind:'add-column',column:region},
    {kind:'set-primary',columns:['id','region']},
    {kind:'move-column',name:'note',after:null},
    {kind:'add-check',check:{name:'valid_region',column:'region',operator:'!=',valueType:'text',value:''}}
   ]
   await execute({action:alterAction,database,entity:'items',baseline:fresh,changes:advanced,confirmed:true})
   const advancedAfter=(await execute({action:readAction,database,entity:'items'})).tableDesign!
   assert.deepEqual(advancedAfter.primaryKeys,['id','region'])
   assert.equal(advancedAfter.columns[0]?.name,'note')
   assert(advancedAfter.constraints.some(c=>c.name==='valid_region'&&c.droppable))
   assert(advancedAfter.constraints.some(c=>c.kind==='foreign'))
   await assert.rejects(execute({action:'mysql.query',database,sql:"INSERT INTO items (id,region) VALUES(3,'')",confirmed:true}))
   assert.equal((await execute({action:'mysql.query',database,sql:'SELECT note FROM items WHERE id=1'})).rows[0]?.note,'original')
   await execute({action:alterAction,database,entity:'items',baseline:advancedAfter,changes:[{kind:'drop-check',name:'valid_region'}],confirmed:true})
   assert(!(await execute({action:readAction,database,entity:'items'})).tableDesign!.constraints.some(c=>c.name==='valid_region'))
   await assert.rejects(execute({action:'mysql.renameTable',database,entity:'items',newName:'renamed_items'}),/CONFIRMATION_REQUIRED/)
   await assert.rejects(execute({action:'mysql.renameTable',database,entity:'items',newName:'parent',confirmed:true}))
   await execute({action:'mysql.renameTable',database,entity:'items',newName:'renamed_items',confirmed:true})
   assert.equal((await execute({action:'mysql.query',database,sql:'SELECT note FROM renamed_items WHERE id=1'})).rows[0]?.note,'original')
   await assert.rejects(execute({action:'mysql.query',database,sql:'SELECT note FROM items'}))
   const renamed=(await execute({action:readAction,database,entity:'renamed_items'})).tableDesign!
   assert(renamed.indexes.some(i=>i.name==='note_idx'))
   await execute({action:'mysql.renameTable',database,entity:'renamed_items',newName:'items',confirmed:true})
   console.log(kind+' native composite primary-key change, lossless column reorder, CHECK enforcement and drop passed')

  }
  if(kind==='clickhouse'){
   const fresh=(await execute({action:readAction,database,entity:'items'})).tableDesign!
   const changes:TableChange[]=[{kind:'add-check',check:{name:'positive_id',column:'id',operator:'>',valueType:'number',value:'0'}},{kind:'options',comment:'Updated table comment'}]
   await execute({action:alterAction,database,entity:'items',baseline:fresh,changes,confirmed:true})
   const next=(await execute({action:readAction,database,entity:'items'})).tableDesign!
   assert.equal(next.options.comment,'Updated table comment');assert(next.constraints.some(c=>c.name==='positive_id'&&c.droppable))
   await assert.rejects(rawClickHouse!.command({query:'INSERT INTO '+database+'.items (id) VALUES (0)'}))
   await execute({action:alterAction,database,entity:'items',baseline:next,changes:[{kind:'drop-check',name:'positive_id'}],confirmed:true})
   assert(!(await execute({action:readAction,database,entity:'items'})).tableDesign!.constraints.some(c=>c.name==='positive_id'))
   console.log('ClickHouse native CHECK and table comment edit passed')
  }
  console.log(kind+' native create with indexes/constraints, guarded ALTER, preservation of rows, stale revision and drop dependency passed')
 }
}finally{try{await cleanup()}finally{await manager.closeAll();await rm(dir,{recursive:true,force:true})}}

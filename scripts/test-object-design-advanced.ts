import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {SessionManager} from '../src/main/connections/manager'
import {newConnectionConfig} from '../src/shared/connection-form'
import {newTableColumn,type TableColumnDraft,type TableKind} from '../src/shared/table-designer'
import type {ExtendedTableDraft,TableChange} from '../src/shared/object-design'
import {clickHouseEngines} from '../src/shared/clickhouse-design'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openClickHouseClients} from '../src/main/connections/clickhouse-client'
import type {ConnectionConfig,DatabaseOperation} from '../src/shared/types'

const kind=(process.env.DBEX_M11_ENGINE||'sqlite') as TableKind,local=process.env.DBEX_DESIGN_LOCAL_FIXTURE==='1'
const port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR
if(!['sqlite','mysql','mariadb','clickhouse'].includes(kind)||kind!=='sqlite'&&(!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD)))throw Error('Explicit disposable loopback fixture required')
const dir=await mkdtemp(join(tmpdir(),'dbex-advanced-design-')),file=join(dir,'fixture.sqlite')
if(kind==='sqlite'){const seed=new DatabaseSync(file);seed.close()}
const config:ConnectionConfig={...newConnectionConfig(kind),name:'Advanced design fixture',host:'127.0.0.1',port:kind==='sqlite'?0:port,username:process.env.DBEX_M11_USERNAME||(kind==='clickhouse'?(local?'':'dbex'):'root'),password:process.env.DBEX_M11_PASSWORD||'',...(kind==='sqlite'?{filePath:file}:{}),...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const manager=new SessionManager(undefined,resolve('dist-electron/sqlite-worker.cjs')),database=kind==='sqlite'?'main':'dbex_advanced_'+randomBytes(6).toString('hex')
let cleanup:()=>Promise<unknown>=async()=>{}
try{
 const session=await manager.connect(config),run=(op:DatabaseOperation)=>manager.execute(session.id,op)
 await manager.setWriteAccess(session.id,true)
 let raw:ReturnType<Awaited<ReturnType<typeof openClickHouseClients>>['make']>|undefined
 if(kind==='clickhouse'){
  const route=await createTransport({ssh:config.ssh}),tls=await loadConnectionTls(config),pool=await openClickHouseClients(config,route,tls)
  raw=pool.make('default',30000)
  cleanup=async()=>{try{await raw!.command({query:'DROP DATABASE IF EXISTS '+database+' SYNC'})}finally{await pool.close();await route.close()}}
  await raw.command({query:'CREATE DATABASE '+database})
 }else if(kind!=='sqlite'){
  await run({action:'mysql.createDatabase',database,confirmed:true});cleanup=()=>run({action:'mysql.dropDatabase',database,confirmed:true})
 }
 const mysql=kind==='mysql'||kind==='mariadb',ch=kind==='clickhouse'
 const create=ch?'clickhouse.createTable':'mysql.createTable',read=ch?'clickhouse.tableDesign':'mysql.tableDesign',alter=ch?'clickhouse.alterTable':'mysql.alterTable',query=ch?'clickhouse.query':'mysql.query'
 const column=(name:string,type:string):TableColumnDraft=>({...newTableColumn(kind,name),type,parameters:'',nullable:false})
 const definition:ExtendedTableDraft={name:'orders',columns:[newTableColumn(kind,'id',true),{...column('price',ch?'Float64':mysql?'DECIMAL':'REAL'),parameters:mysql?'18,2':'',defaultMode:'literal',defaultValue:'2.5'},{...column('quantity',ch?'UInt64':mysql?'INT':'INTEGER'),defaultMode:'literal',defaultValue:'2'},{...column('total',ch?'Float64':mysql?'DECIMAL':'REAL'),parameters:mysql?'18,2':'',generatedMode:ch?'materialized':'stored',generatedExpression:'price * quantity'},{...column('code',ch?'String':mysql?'VARCHAR':'TEXT'),parameters:mysql?'64':'',defaultMode:'expression',defaultValue:"UPPER('new')"}],checks:[{name:'positive',column:'',operator:'>=',valueType:'number',value:'',expression:'price >= 0 AND quantity BETWEEN 1 AND 100'}],...(ch?{engine:'MergeTree',clickhouse:{settings:{index_granularity:'4096'}}}:{})}
 if(kind==='mariadb')definition.columns[3]!.nullable=true
 if(ch)definition.columns[4]!.defaultValue="upper('new')"
 if(mysql)definition.columns.push({...column('state','ENUM'),enumValues:['new','ready'],defaultMode:'literal',defaultValue:'new',charset:'utf8mb4',collation:'utf8mb4_bin'},{...column('modified','TIMESTAMP'),parameters:'6',defaultMode:'current-timestamp',onUpdate:'current-timestamp'})
 if(ch)definition.columns.push({...column('tags','Array'),parameters:'String',codec:'ZSTD(3)'},{...column('created','DateTime'),defaultMode:'expression',defaultValue:'now()'})
 await run({action:create,database,definition,confirmed:true})
 if(raw)await raw.command({query:'INSERT INTO '+database+'.orders(id) VALUES(1)'})
 else await run({action:'mysql.query',database,sql:'INSERT INTO orders(id) VALUES(1)',confirmed:true})
 const rows=(await run({action:query,database,sql:'SELECT total,code FROM orders'})).rows
 assert.equal(Number(rows[0]?.total),5);assert.equal(rows[0]?.code,'NEW')
 if(raw)await assert.rejects(raw.command({query:'INSERT INTO '+database+'.orders(id,price) VALUES(2,-1)'}))
 else await assert.rejects(run({action:'mysql.query',database,sql:'INSERT INTO orders(id,price) VALUES(2,-1)',confirmed:true}))
 const baseline=(await run({action:read,database,entity:'orders'})).tableDesign!
 assert(baseline.constraints.some(c=>c.name==='positive'))
 if(mysql){
  for(const name of ['total','code','state','modified'])assert(baseline.columns.find(c=>c.name===name)?.draft,name+' must round-trip native metadata')
  const state=baseline.columns.find(c=>c.name==='state')!.draft!,modified=baseline.columns.find(c=>c.name==='modified')!.draft!,code=baseline.columns.find(c=>c.name==='code')!.draft!
  assert.equal(modified.onUpdate,'current-timestamp');assert.deepEqual(state.enumValues,['new','ready'])
  await run({action:alter,database,entity:'orders',baseline,changes:[{kind:'modify-column',name:'state',column:{...state,enumValues:['new','ready','done']}},{kind:'modify-column',name:'modified',column:{...modified,comment:'retained automatic timestamp'}},{kind:'modify-column',name:'code',column:{...code,comment:'retained expression charset'}}],confirmed:true})
  const after=(await run({action:read,database,entity:'orders'})).tableDesign!
  assert.equal(after.columns.find(c=>c.name==='modified')!.draft!.onUpdate,'current-timestamp')
  assert.equal(after.columns.find(c=>c.name==='state')!.draft!.collation,'utf8mb4_bin')
  await run({action:'mysql.query',database,sql:"INSERT INTO orders(id,state) VALUES(3,'done')",confirmed:true})
  assert.equal((await run({action:query,database,sql:'SELECT code FROM orders WHERE id=3'})).rows[0]?.code,'NEW')
  await assert.rejects(run({action:alter,database,entity:'orders',baseline,changes:[{kind:'drop-check',name:'positive'}],confirmed:true}),/结构已变化/)
 }
 if(ch){
  assert.equal(baseline.columns.find(c=>c.name==='tags')!.draft!.codec,'ZSTD(3)')
  const total=baseline.columns.find(c=>c.name==='total')!.draft!
  assert.equal(total.generatedMode,'materialized')
  await run({action:alter,database,entity:'orders',baseline,changes:[{kind:'modify-column',name:'total',column:{...total,generatedExpression:'price * quantity * 2'}}],confirmed:true})
  let after=(await run({action:read,database,entity:'orders'})).tableDesign!
  await run({action:alter,database,entity:'orders',baseline:after,changes:[{kind:'materialize-column',name:'total'}],confirmed:true})
  assert.equal(Number((await run({action:query,database,sql:'SELECT total FROM orders'})).rows[0]?.total),10)
  after=(await run({action:read,database,entity:'orders'})).tableDesign!
  const changes:TableChange[]=[{kind:'clickhouse-options',ttlExpression:'created + INTERVAL 60 DAY',settings:{merge_with_ttl_timeout:'3600'}}]
  await run({action:alter,database,entity:'orders',baseline:after,changes,confirmed:true})
  after=(await run({action:read,database,entity:'orders'})).tableDesign!;assert.match(after.definition,/TTL/)
  await run({action:alter,database,entity:'orders',baseline:after,changes:[{kind:'clickhouse-options',removeTtl:true}],confirmed:true})
  const tasks=await run({action:'clickhouse.management',database,entity:'orders',view:'mutations',limit:100});assert(tasks.rows.some(r=>r.is_done==='1'))
  for(const [i,engine] of clickHouseEngines.entries()){
   await run({action:create,database,definition:{name:'engine_'+i,engine,columns:[newTableColumn(kind,'id',true),column('version','UInt64'),column('sign','Int8'),column('amount','Int64')],clickhouse:{...(engine==='ReplacingMergeTree'||engine==='VersionedCollapsingMergeTree'?{versionColumn:'version'}:{}),...(engine.includes('Collapsing')?{signColumn:'sign'}:{}),...(engine==='SummingMergeTree'?{sumColumns:['amount']}:{})}},confirmed:true})
  }
 }
 console.log(kind+' advanced fields: native generated values, defaults, expression CHECK, preserved metadata and engine options passed')
}finally{try{await cleanup()}finally{await manager.closeAll();await rm(dir,{recursive:true,force:true})}}

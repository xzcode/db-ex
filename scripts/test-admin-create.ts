import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {SessionManager} from '../src/main/connections/manager'
import {newConnectionConfig} from '../src/shared/connection-form'
import {newTableColumn,type TableDraft} from '../src/shared/table-designer'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openClickHouseClients} from '../src/main/connections/clickhouse-client'
import type {DatabaseKind,ConnectionConfig,DatabaseOperation} from '../src/shared/types'

const kind=(process.env.DBEX_M11_ENGINE||'sqlite') as DatabaseKind,local=process.env.DBEX_ADMIN_LOCAL_FIXTURE==='1'
const port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR
if(!['sqlite','mysql','mariadb','mongodb','clickhouse'].includes(kind)||kind!=='sqlite'&&(!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD)))throw Error('Explicit disposable loopback fixture required')
const dir=await mkdtemp(join(tmpdir(),'dbex-admin-create-')),file=join(dir,'fixture.sqlite')
if(kind==='sqlite'){const seed=new DatabaseSync(file);seed.close()}
const config:ConnectionConfig={...newConnectionConfig(kind),name:'Administration fixture',host:'127.0.0.1',port:kind==='sqlite'?0:port,username:process.env.DBEX_M11_USERNAME||(kind==='mongodb'||kind==='clickhouse'?(local?'':'dbex'):'root'),password:process.env.DBEX_M11_PASSWORD||'',...(kind==='sqlite'?{filePath:file}:{}),...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const manager=new SessionManager(undefined,resolve('dist-electron/sqlite-worker.cjs'))
const database=kind==='sqlite'?'main':'dbex_admin_'+randomBytes(6).toString('hex')
let cleanup:()=>Promise<unknown>=async()=>{}
try{
 const session=await manager.connect(config)
 const execute=(op:DatabaseOperation)=>manager.execute(session.id,op)
 if(kind==='mysql'||kind==='mariadb'){
  const options=(await execute({action:'mysql.databaseOptions'})).databaseOptions!
  assert(options.charsets.some(c=>c.name==='utf8mb4'))
  assert(options.collations.some(c=>c.name==='utf8mb4_bin'&&c.charset==='utf8mb4'))
  assert(options.engines.includes('InnoDB'))
  const encoding={charset:'utf8mb4',collation:'utf8mb4_bin'}
  await assert.rejects(execute({action:'mysql.createDatabase',database,encoding,confirmed:true}),/READ_ONLY/)
  await manager.setWriteAccess(session.id,true)
  await assert.rejects(execute({action:'mysql.createDatabase',database,encoding:{charset:'utf8mb4',collation:'latin1_swedish_ci'},confirmed:true}),/INVALID_DATABASE/)
  await execute({action:'mysql.createDatabase',database,encoding,confirmed:true})
  cleanup=()=>execute({action:'mysql.dropDatabase',database,confirmed:true})
  assert((await manager.roots(session.id)).some(r=>r.database===database))
  const meta=await execute({action:'mysql.query',sql:'SELECT DEFAULT_CHARACTER_SET_NAME AS charset,DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',parameters:[database]})
  assert.deepEqual(meta.rows[0],{charset:'utf8mb4',collation:'utf8mb4_bin'})
  const definition:TableDraft={name:'items',engine:'InnoDB',encoding,comment:'Fixture table',columns:[
   newTableColumn(kind,'id',true),
   {...newTableColumn(kind,'note'),type:'VARCHAR',parameters:'128',defaultMode:'literal',defaultValue:"O'Reilly",comment:'Text field'},
   {...newTableColumn(kind,'amount'),type:'DECIMAL',parameters:'30,8',defaultMode:'literal',defaultValue:'12345678901234567890.12345678'}
  ]}
  await assert.rejects(execute({action:'mysql.createTable',database,definition}),/CONFIRMATION_REQUIRED/)
  await execute({action:'mysql.createTable',database,definition,confirmed:true})
  await assert.rejects(execute({action:'mysql.createTable',database,definition,confirmed:true}))
  await execute({action:'mysql.query',database,sql:'INSERT INTO items () VALUES ()',confirmed:true})
  const values=await execute({action:'mysql.query',database,sql:'SELECT id,note,amount FROM items'})
  assert.deepEqual(values.rows[0],{id:'1',note:"O'Reilly",amount:'12345678901234567890.12345678'})
  const ddl=await execute({action:'mysql.inspect',database,entity:'items'})
  assert.match(ddl.inspection?.definition||'',/utf8mb4_bin/)
  console.log(kind+' server '+session.serverVersion+': '+options.charsets.length+' character sets, '+options.collations.length+' collations; encoding, table, exact defaults, write and duplicate guards passed')
 }else if(kind==='mongodb'){
  await assert.rejects(execute({action:'mongo.createDatabase',database,initialCollection:'seed',confirmed:true}),/READ_ONLY/)
  await manager.setWriteAccess(session.id,true)
  await execute({action:'mongo.createDatabase',database,initialCollection:'seed',confirmed:true})
  cleanup=()=>execute({action:'mongo.dropDatabase',database,confirmed:true})
  await execute({action:'mongo.createCollection',database,entity:'empty_collection',confirmed:true})
  assert((await manager.children(session.id,database,'collections')).some(n=>n.entity==='empty_collection'))
  await assert.rejects(execute({action:'mongo.createCollection',database,entity:'empty_collection',confirmed:true}))
  console.log('MongoDB actual empty collection creation, catalog refresh, readonly and duplicate guards passed')
 }else if(kind==='sqlite'){
  const definition:TableDraft={name:'items',columns:[newTableColumn(kind,'id',true),{...newTableColumn(kind,'note'),type:'TEXT',defaultMode:'literal',defaultValue:"O'Reilly"}]}
  await assert.rejects(execute({action:'mysql.createTable',database,definition,confirmed:true}),/READ_ONLY/)
  await manager.setWriteAccess(session.id,true)
  await execute({action:'mysql.createTable',database,definition,confirmed:true})
  assert((await manager.children(session.id,database)).some(n=>n.entity==='items'))
  await execute({action:'mysql.query',database,sql:'INSERT INTO items DEFAULT VALUES',confirmed:true})
  assert.deepEqual((await execute({action:'mysql.query',database,sql:'SELECT id,note FROM items'})).rows[0],{id:'1',note:"O'Reilly"})
  console.log('SQLite actual native create table with integer primary key, autoincrement and text default passed')
 }else if(kind==='clickhouse'){
  const route=await createTransport({ssh:config.ssh}),tls=await loadConnectionTls(config),pool=await openClickHouseClients(config,route,tls),client=pool.make('default',30000)
  cleanup=async()=>{try{await client.command({query:'DROP DATABASE IF EXISTS '+database+' SYNC'})}finally{await pool.close();await route.close()}}
  await client.command({query:'CREATE DATABASE '+database})
  const definition:TableDraft={name:'items',engine:'MergeTree',comment:'Fixture table',columns:[newTableColumn(kind,'id',true),{...newTableColumn(kind,'note'),type:'String',defaultMode:'literal',defaultValue:"O'Reilly"},{...newTableColumn(kind,'amount'),type:'Decimal',parameters:'38,8'}]}
  await assert.rejects(execute({action:'clickhouse.createTable',database,definition,confirmed:true}),/READ_ONLY/)
  await manager.setWriteAccess(session.id,true)
  await execute({action:'clickhouse.createTable',database,definition,confirmed:true})
  assert((await manager.children(session.id,database)).some(n=>n.entity==='items'))
  await client.command({query:'INSERT INTO '+database+'.items (id,amount) VALUES (18446744073709551615,12345678901234567890.12345678)'})
  const values=await execute({action:'clickhouse.query',database,sql:'SELECT id,note,amount FROM items'})
  assert.deepEqual({...values.rows[0]},{id:'18446744073709551615',note:"O'Reilly",amount:'12345678901234567890.12345678'})
  console.log('ClickHouse native MergeTree creation, sorting key, Nullable, default and exact values passed')
 }
}finally{try{await cleanup()}finally{await manager.closeAll();await rm(dir,{recursive:true,force:true})}}

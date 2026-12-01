import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {SessionManager} from '../src/main/connections/manager'
import {newConnectionConfig} from '../src/shared/connection-form'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openMysqlClient} from '../src/main/connections/mysql-client'
import {openClickHouseClients} from '../src/main/connections/clickhouse-client'
import {newProgramDraft,type ProgramEngine,type ProgramKind,type ProgramDraft,type ProgramSnapshot} from '../src/shared/program-design'
import type {ConnectionConfig,DatabaseOperation} from '../src/shared/types'

const kind=(process.env.DBEX_M11_ENGINE||'sqlite') as ProgramEngine,local=process.env.DBEX_DESIGN_LOCAL_FIXTURE==='1',port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR
if(!['sqlite','mysql','mariadb','clickhouse'].includes(kind))throw Error('This fixture supports SQL engines only')
if(kind!=='sqlite'&&(!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD)))throw Error('Explicit disposable loopback fixture required')
const dir=await mkdtemp(join(tmpdir(),'dbex-program-design-')),file=join(dir,'fixture.sqlite'),database=kind==='sqlite'?'main':'dbex_program_'+randomBytes(6).toString('hex'),functionName='fn_'+randomBytes(6).toString('hex')
if(kind==='sqlite'){const db=new DatabaseSync(file);db.close()}
const config:ConnectionConfig={...newConnectionConfig(kind),name:'Program designer fixture',host:'127.0.0.1',port:kind==='sqlite'?0:port,username:process.env.DBEX_M11_USERNAME||(kind==='clickhouse'?(local?'':'dbex'):'root'),password:process.env.DBEX_M11_PASSWORD||'',...(kind==='sqlite'?{filePath:file}:{}),...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const manager=new SessionManager(undefined,resolve('dist-electron/sqlite-worker.cjs'))
const transport=kind==='sqlite'?undefined:await createTransport({ssh:config.ssh,proxy:config.proxy,timeoutMs:config.connectTimeoutMs})
const mysql=kind==='mysql'||kind==='mariadb'?await openMysqlClient(config,transport!,await loadConnectionTls(config)):undefined
const chPool=kind==='clickhouse'?await openClickHouseClients(config,transport!,await loadConnectionTls(config)):undefined
const ch=chPool?.make('default'),rawSqlite=kind==='sqlite'?new DatabaseSync(file):undefined
const command=async(sql:string)=>{if(mysql)await mysql.query(sql);else if(ch)await ch.command({query:sql});else rawSqlite!.exec(sql)}
const query=async(sql:string):Promise<Record<string,unknown>[]>=>{if(mysql)return (await mysql.query(sql))[0] as Record<string,unknown>[];if(ch)return (await ch.query({query:sql,format:'JSONEachRow'})).json<Record<string,unknown>>();return rawSqlite!.prepare(sql).all()}
const target=(entity:string)=>(kind==='mysql'||kind==='mariadb'?'`'+database+'`.`'+entity+'`':'"'+database+'"."'+entity+'"')
const grantAccount='dbex_grant_'+randomBytes(6).toString('hex');let grantAccountCreated=false
try{
 if(kind!=='sqlite')await command('CREATE DATABASE '+database)
 if(mysql)await command('USE '+database)
 const session=await manager.connect(config),execute=(op:DatabaseOperation)=>manager.execute(session.id,op)
 const load=async(objectKind:ProgramKind,entity:string)=>(await execute({action:'program.load',database,kind:objectKind,entity})).programDesign!
 const save=(draft:ProgramDraft,baseline?:ProgramSnapshot)=>execute({action:'program.save',database,draft,baseline,allowReplace:true,confirmed:true})
 const drop=async(objectKind:ProgramKind,entity:string)=>execute({action:'program.drop',database,kind:objectKind,entity,baseline:await load(objectKind,entity),confirmed:true})
 await command('CREATE TABLE '+target('items')+' (id '+(kind==='clickhouse'?'Int32':'INTEGER')+', name '+(kind==='clickhouse'?'String':'VARCHAR(50)')+')'+(kind==='clickhouse'?' ENGINE=MergeTree ORDER BY id':''))
 await command('INSERT INTO '+target('items')+" VALUES (1,'native')")
 const view={...newProgramDraft(kind,'view'),name:'visible_items',body:'SELECT id,name FROM '+target('items')}
 await assert.rejects(save(view),/READ_ONLY/)
 await manager.setWriteAccess(session.id,true)
 await save(view)
 let baseline=await load('view',view.name)
 assert(baseline.editable);assert.match(baseline.definition,/CREATE/)
 await save({...view,body:'SELECT id,upper(name) AS name FROM '+target('items')},baseline)
 assert.equal((await query('SELECT name FROM '+target('visible_items')))[0]!.name,'NATIVE')
 await assert.rejects(save(view,baseline),/已变化/)
 await assert.rejects(save(view))
 assert((await execute({action:'program.list',database,kind:'view'})).programObjects?.some(p=>p.name===view.name))
 if(kind==='sqlite'){
  await command('CREATE TABLE audit(value TEXT)')
  const trigger={...newProgramDraft(kind,'trigger'),name:'item_audit',table:'items',body:"INSERT INTO audit VALUES('before');"}
  await save(trigger);baseline=await load('trigger',trigger.name)
  await save({...trigger,body:"INSERT INTO audit VALUES('after');"},baseline)
  await command("INSERT INTO items VALUES(2,'second')")
  assert.equal((await query('SELECT value FROM audit'))[0]!.value,'after')
  const fresh=await load('view',view.name)
  await assert.rejects(save({...view,body:'SELECT absent FROM items'},fresh))
  assert.equal((await query('SELECT name FROM visible_items WHERE id=1'))[0]!.name,'NATIVE')
  await drop('trigger',trigger.name)
 }else{
  const fn={...newProgramDraft(kind,'function'),name:functionName,body:kind==='clickhouse'?'x + 1':'RETURN x + 1'}
  await save(fn)
  if(mysql){
   await command("CREATE USER '"+grantAccount+"'@'localhost' ACCOUNT LOCK");grantAccountCreated=true
   await command('GRANT EXECUTE, ALTER ROUTINE ON FUNCTION '+target(fn.name)+" TO '"+grantAccount+"'@'localhost' WITH GRANT OPTION")
  }
  baseline=await load('function',fn.name)
  const originalGrants=mysql?await query("SELECT User,Host,Proc_priv FROM mysql.procs_priv WHERE Db='"+database+"' AND Routine_name='"+fn.name+"' ORDER BY Host,User"):[]
  assert(baseline.editable,baseline.reason)
  await save({...fn,body:kind==='clickhouse'?'x + 2':'RETURN x + 2'},baseline)
  assert.equal(Number((await query('SELECT '+(kind==='clickhouse'?'"'+fn.name+'"':target(fn.name))+'(5) AS result'))[0]!.result),7)
  const after=await load('function',fn.name)
  if(kind!=='clickhouse'){
   assert.equal(after.context.sqlMode,baseline.context.sqlMode);assert.equal(after.context.charset,baseline.context.charset);assert.equal(after.context.collation,baseline.context.collation)
   assert.match(after.definition,/SQL SECURITY INVOKER/)
   if(kind==='mysql')assert.deepEqual(after.grants,baseline.grants)
   assert.deepEqual(await query("SELECT User,Host,Proc_priv FROM mysql.procs_priv WHERE Db='"+database+"' AND Routine_name='"+fn.name+"' ORDER BY Host,User"),originalGrants)
   const proc={...newProgramDraft(kind,'procedure'),name:'count_items',body:'BEGIN\nSELECT COUNT(*) AS n FROM '+target('items')+';\nEND'}
   await save(proc);const p=await load('procedure',proc.name)
   await save({...proc,body:'BEGIN\nSELECT COUNT(*) + 10 AS n FROM '+target('items')+';\nEND'},p)
   const [sets]=await mysql!.query('CALL '+target(proc.name)+'()') as unknown as [Record<string,unknown>[][]]
   assert.equal(Number(sets[0]![0]!.n),11)
   await command('CREATE TABLE '+target('audit')+'(value VARCHAR(50))')
   const trigger={...newProgramDraft(kind,'trigger'),name:'item_audit',table:'items',body:'BEGIN\nINSERT INTO '+target('audit')+" VALUES ('before');\nEND"}
   await save(trigger);const t=await load('trigger',trigger.name)
   await save({...trigger,body:'BEGIN\nINSERT INTO '+target('audit')+" VALUES ('after');\nEND"},t)
   await command('INSERT INTO '+target('items')+" VALUES (2,'second')")
   assert.equal((await query('SELECT value FROM '+target('audit')))[0]!.value,'after')
   // A native syntax failure must not silently discard an existing routine.
   const prior=await load('function',fn.name)
   await assert.rejects(save({...fn,body:'RETURN x +'},prior),/PROGRAM_RESTORED/)
   assert.equal(Number((await query('SELECT '+target(fn.name)+'(5) AS result'))[0]!.result),7)
   assert.deepEqual(await query("SELECT User,Host,Proc_priv FROM mysql.procs_priv WHERE Db='"+database+"' AND Routine_name='"+fn.name+"' ORDER BY Host,User"),originalGrants)
   await drop('trigger',trigger.name);await drop('procedure',proc.name)
  }
  await drop('function',fn.name)
 }
 await drop('view',view.name)
 assert.equal((await query('SELECT name FROM '+target('items')+' WHERE id=1'))[0]!.name,'native')
 console.log(kind+' program designer: native create/load/edit/drop, stale protection, permissions, executable definitions and preserved source records passed')
}finally{
 try{if(kind!=='sqlite'){if(kind==='clickhouse')await command('DROP FUNCTION IF EXISTS '+functionName);await command('DROP DATABASE IF EXISTS '+database)}}finally{try{if(grantAccountCreated)await command("DROP USER '"+grantAccount+"'@'localhost'")}finally{await manager.closeAll();await mysql?.end();await chPool?.close();await transport?.close();rawSqlite?.close();await rm(dir,{recursive:true,force:true})}}
}

import {createHash} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import type {OperationResult} from '../../shared/types'
import {programBody,programDropSql,programError,programIdentifier,programKinds,programPlan,programScope,programTarget,programTokens,splitNativeProgram,type ProgramDraft,type ProgramEngine,type ProgramGrant,type ProgramKind,type ProgramOperation,type ProgramSnapshot,type ProgramSummary} from '../../shared/program-design'
import {designLiteral} from '../../shared/table-designer'
import {checkAborted,emptyResult,requireWrite,type OperationContext} from './common'

export interface ProgramBackend{
 /** Return complete native values, not display-truncated cells; reject truncation. */
 query(sql:string,limit?:number):Promise<Record<string,unknown>[]>
 command(sql:string):Promise<void>
 transactionActive:boolean
 invalidate?:()=>void
}
export type ProgramResult=OperationResult&{programDesign?:ProgramSnapshot;programObjects?:ProgramSummary[]}
const lit=(s:string)=>designLiteral(s,256*1024)
function text(row:Record<string,unknown>|undefined,key:string){const v=row?.[key];return v===null||v===undefined?'':String(v)}
function value(row:Record<string,unknown>|undefined,...keys:string[]){for(const key of keys){const entry=Object.entries(row||{}).find(([k])=>k.toLowerCase()===key.toLowerCase());if(entry&&entry[1]!==null&&entry[1]!==undefined)return String(entry[1])}return ''}
function seal(input:Omit<ProgramSnapshot,'revision'>):ProgramSnapshot{
 if(Buffer.byteLength(JSON.stringify(input))>2*1024*1024)throw programError('程序对象超过完整读取上限')
 return {...input,revision:createHash('sha256').update(JSON.stringify(input)).digest('hex')}
}
function verify(actual:ProgramSnapshot,baseline:unknown){if(!baseline||JSON.stringify(actual)!==JSON.stringify(baseline))throw programError('程序对象已变化，请重新加载')}
function offset(input:unknown){if(input===undefined)return 0;if(typeof input!=='number'||!Number.isSafeInteger(input)||input<0||input>1000000)throw programError();return input}
function sqlName(name:string){if(!/^[A-Za-z0-9_]+$/.test(name))throw programError('无法保留原始 SQL 创建上下文');return name}
function splitView(definition:string){
 const tokens=programTokens(definition),as=tokens.find(t=>t.kind==='word'&&t.word==='AS'&&t.depth===0)
 if(!as)throw programError('无法无损解析原始定义')
 let end=definition.length
 const tail=tokens.filter(t=>t.start>as.start)
 if(tail.at(-1)?.value===';')end=tail.pop()!.start
 if(tail.at(-1)?.kind==='string'&&tail.at(-2)?.word==='COMMENT'&&tail.at(-2)?.depth===0)end=tail.at(-2)!.start
 if(tail.at(-1)?.word==='OPTION'&&tail.at(-2)?.word==='CHECK'&&['LOCAL','CASCADED'].includes(tail.at(-3)?.word||'')&&tail.at(-4)?.word==='WITH')end=tail.at(-4)!.start
 return definition.slice(as.end,end).trim()
}
function editable(snapshot:Omit<ProgramSnapshot,'revision'>,body:string){
 try{
  const parsed=programBody(snapshot.engine,snapshot.kind,body),parts=splitNativeProgram(snapshot.engine,snapshot.database,snapshot.kind,snapshot.name,snapshot.definition,body)
  snapshot.body=parsed;snapshot.prefix=parts.prefix;snapshot.suffix=parts.suffix
  if(snapshot.kind!=='view'&&snapshot.engine!=='sqlite'&&parts.suffix.trim()&&!/^;?\s*$/.test(parts.suffix))throw programError('无法无损解析原始定义')
  snapshot.editable=snapshot.droppable
 }catch(error){snapshot.editable=false;snapshot.reason=error instanceof Error?error.message:'PROGRAM_DESIGN: 无法无损解析原始定义'}
 return snapshot
}
function snapshotBase(engine:ProgramEngine,database:string,kind:ProgramKind,name:string,definition:string):Omit<ProgramSnapshot,'revision'>{
 let allowed=true;try{programScope(engine,database,kind,true)}catch{allowed=false}
 return {engine,database,kind,name,definition,body:'',prefix:'',suffix:'',context:{},editable:false,droppable:allowed,...(!allowed?{reason:'PROGRAM_DESIGN: 不允许修改系统数据库'}:{})}
}
async function mysqlGrants(io:ProgramBackend,database:string,kind:ProgramKind,name:string):Promise<ProgramGrant[]>{
 const rows=await io.query('SELECT User,Host,Proc_priv FROM mysql.procs_priv WHERE Db='+lit(database)+' AND Routine_name='+lit(name)+' AND Routine_type='+lit(kind.toUpperCase())+' ORDER BY Host,User',501)
 if(rows.length>500)throw programError('无法完整读取例程授权')
 return rows.map(r=>{
  const p=text(r,'Proc_priv').split(',').map(s=>s.trim().toUpperCase()).filter(Boolean)
  if(p.some(v=>!['EXECUTE','ALTER ROUTINE','GRANT'].includes(v)))throw programError('无法完整读取例程授权')
  const user=text(r,'User'),host=text(r,'Host');lit(user);lit(host)
  return {user,host,privileges:p.filter(v=>v!=='GRANT').sort(),grantOption:p.includes('GRANT')}
 })
}
async function restoreMysqlGrants(io:ProgramBackend,snapshot:ProgramSnapshot){
 if(!snapshot.grants)return
 const current=await mysqlGrants(io,snapshot.database,snapshot.kind,snapshot.name),target=snapshot.kind.toUpperCase()+' '+programTarget(snapshot.engine,snapshot.database,snapshot.kind,snapshot.name)
 for(const grant of current){
  const expected=snapshot.grants.find(g=>g.user===grant.user&&g.host===grant.host)
  if(expected&&JSON.stringify(expected)===JSON.stringify(grant))continue
  const account=lit(grant.user)+'@'+lit(grant.host)
  if(grant.grantOption)await io.command('REVOKE GRANT OPTION ON '+target+' FROM '+account)
  if(grant.privileges.length)await io.command('REVOKE '+grant.privileges.join(', ')+' ON '+target+' FROM '+account)
 }
 for(const grant of snapshot.grants){
  if(!grant.privileges.length){if(grant.grantOption)throw programError('无法完整恢复例程授权');continue}
  await io.command('GRANT '+grant.privileges.join(', ')+' ON '+target+' TO '+lit(grant.user)+'@'+lit(grant.host)+(grant.grantOption?' WITH GRANT OPTION':''))
 }
 const after=await mysqlGrants(io,snapshot.database,snapshot.kind,snapshot.name)
 if(JSON.stringify(after)!==JSON.stringify(snapshot.grants))throw programError('无法完整恢复例程授权')
}
async function mysqlExists(io:ProgramBackend,database:string,kind:ProgramKind,name:string){
 const table=kind==='view'?'VIEWS':kind==='trigger'?'TRIGGERS':'ROUTINES',schema=kind==='view'?'TABLE_SCHEMA':kind==='trigger'?'TRIGGER_SCHEMA':'ROUTINE_SCHEMA',field=kind==='view'?'TABLE_NAME':kind==='trigger'?'TRIGGER_NAME':'ROUTINE_NAME'
 return (await io.query('SELECT '+field+' FROM information_schema.'+table+' WHERE '+schema+'='+lit(database)+' AND '+field+'='+lit(name)+(kind==='function'||kind==='procedure'?' AND ROUTINE_TYPE='+lit(kind.toUpperCase()):'')+' LIMIT 1',1)).length>0
}
async function mysqlLoad(engine:'mysql'|'mariadb',database:string,kind:ProgramKind,name:string,io:ProgramBackend):Promise<ProgramSnapshot>{
 programScope(engine,database,kind);programIdentifier(engine,name)
 if(!await mysqlExists(io,database,kind,name))throw programError('程序对象不存在')
 const rows=await io.query('SHOW CREATE '+kind.toUpperCase()+' '+programTarget(engine,database,kind,name),1),row=rows[0]
 const definition=value(row,'Create '+kind,'SQL Original Statement')
 if(!definition)throw programError('没有权限完整读取原始定义')
 const input=snapshotBase(engine,database,kind,name,definition)
 input.context={sqlMode:value(row,'sql_mode'),hasSqlMode:String(Object.keys(row||{}).some(k=>k.toLowerCase()==='sql_mode')),charset:value(row,'character_set_client'),collation:value(row,'collation_connection'),databaseCollation:value(row,'Database Collation')}
 if(kind==='view'){
  try{editable(input,splitView(definition))}catch{input.reason='PROGRAM_DESIGN: 无法无损解析原始定义'}
 }
 else {
  const meta=await io.query(kind==='trigger'?'SELECT ACTION_STATEMENT,EVENT_OBJECT_TABLE,ACTION_TIMING,EVENT_MANIPULATION,ACTION_ORDER FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='+lit(database)+' AND TRIGGER_NAME='+lit(name)+' LIMIT 1':'SELECT ROUTINE_DEFINITION FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='+lit(database)+' AND ROUTINE_NAME='+lit(name)+' AND ROUTINE_TYPE='+lit(kind.toUpperCase())+' LIMIT 1',1)
  editable(input,text(meta[0],kind==='trigger'?'ACTION_STATEMENT':'ROUTINE_DEFINITION'))
  if(kind==='trigger'&&input.editable){
   const siblings=await io.query('SELECT TRIGGER_NAME,ACTION_ORDER FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA='+lit(database)+' AND EVENT_OBJECT_TABLE='+lit(text(meta[0],'EVENT_OBJECT_TABLE'))+' AND ACTION_TIMING='+lit(text(meta[0],'ACTION_TIMING'))+' AND EVENT_MANIPULATION='+lit(text(meta[0],'EVENT_MANIPULATION'))+' ORDER BY ACTION_ORDER,TRIGGER_NAME',501)
   if(siblings.length>500)throw programError('程序对象超过完整读取上限')
   input.context.triggerOrder=JSON.stringify(siblings)
   const i=siblings.findIndex(r=>text(r,'TRIGGER_NAME')===name),previous=siblings[i-1],next=siblings[i+1]
   const order=previous?'FOLLOWS '+programIdentifier(engine,text(previous,'TRIGGER_NAME')):next?'PRECEDES '+programIdentifier(engine,text(next,'TRIGGER_NAME')):''
   if(order){
    // SHOW CREATE does not retain FOLLOWS/PRECEDES; preserve native order explicitly.
    if(!/FOR\s+EACH\s+ROW\s*$/i.test(input.prefix)){input.editable=false;input.reason='PROGRAM_DESIGN: 无法保留原触发器执行顺序'}
    else input.prefix=input.prefix.replace(/FOR\s+EACH\s+ROW\s*$/i,'FOR EACH ROW '+order+'\n')
   }
  }
 }
 if(engine==='mysql'&&(kind==='function'||kind==='procedure')){
  try{input.grants=await mysqlGrants(io,database,kind,name)}catch{input.editable=false;input.reason='PROGRAM_DESIGN: 需要读取例程授权后才能安全替换正文'}
 }
 return seal(input)
}
async function clickhouseLoad(database:string,kind:ProgramKind,name:string,io:ProgramBackend):Promise<ProgramSnapshot>{
 programScope('clickhouse',database,kind);programIdentifier('clickhouse',name)
 const rows=await io.query(kind==='view'?'SELECT engine,create_table_query FROM system.tables WHERE database='+lit(database)+' AND name='+lit(name)+' LIMIT 1':'SELECT origin,create_query FROM system.functions WHERE name='+lit(name)+' LIMIT 1',1),row=rows[0]
 if(!row)throw programError('程序对象不存在')
 const definition=text(row,kind==='view'?'create_table_query':'create_query'),input=snapshotBase('clickhouse',database,kind,name,definition)
 if(kind==='view'&&text(row,'engine')!=='View'||kind==='function'&&text(row,'origin')!=='SQLUserDefined'){
  input.editable=false;input.droppable=false;input.reason='PROGRAM_DESIGN: 此特殊对象仅支持查看原始定义';return seal(input)
 }
 if(kind==='view'){
  // Retain native column definitions, DEFINER and SQL SECURITY verbatim.
  try{editable(input,splitView(definition))}catch{input.reason='PROGRAM_DESIGN: 无法无损解析原始定义'}
 }else{
  try{
   const ts=programTokens(definition),arrow=ts.findIndex((t,i)=>t.value==='-'&&ts[i+1]?.value==='>'),start=ts[arrow+1]?.end
   if(arrow<0||start===undefined){input.reason='PROGRAM_DESIGN: 无法无损解析原始定义'}
   else editable(input,definition.slice(start).trim().replace(/;\s*$/,''))
  }catch{input.reason='PROGRAM_DESIGN: 无法无损解析原始定义'}
 }
 input.context.scope=kind==='function'?'server':'database'
 return seal(input)
}
async function listServer(engine:Exclude<ProgramEngine,'sqlite'>,op:Extract<ProgramOperation,{action:'program.list'}>,io:ProgramBackend):Promise<ProgramResult>{
 const at=offset(op.offset),kinds=op.kind?[op.kind]:programKinds(engine)
 for(const kind of kinds)programScope(engine,op.database,kind)
 const filters=(kind:ProgramKind)=>kinds.includes(kind)
 const queries:string[]=[]
 if(engine==='clickhouse'){
  if(filters('view'))queries.push("SELECT 'view' AS kind,name,'' AS parent,'database' AS scope FROM system.tables WHERE database="+lit(op.database)+" AND engine IN ('View','MaterializedView','LiveView','WindowView')")
  if(filters('function'))queries.push("SELECT 'function' AS kind,name,'' AS parent,'server' AS scope FROM system.functions WHERE origin='SQLUserDefined'")
 }else{
  if(filters('view'))queries.push("SELECT 'view' AS kind,TABLE_NAME AS name,'' AS parent,'database' AS scope FROM information_schema.VIEWS WHERE TABLE_SCHEMA="+lit(op.database))
  if(filters('trigger'))queries.push("SELECT 'trigger' AS kind,TRIGGER_NAME AS name,EVENT_OBJECT_TABLE AS parent,'database' AS scope FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA="+lit(op.database))
  for(const kind of ['function','procedure'] as const)if(filters(kind))queries.push('SELECT '+lit(kind)+" AS kind,ROUTINE_NAME AS name,'' AS parent,'database' AS scope FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA="+lit(op.database)+' AND ROUTINE_TYPE='+lit(kind.toUpperCase()))
 }
 if(!queries.length)throw programError('当前引擎不支持此程序对象')
 const rows=await io.query('SELECT kind,name,parent,scope FROM ('+queries.join(' UNION ALL ')+') AS dbex_programs ORDER BY kind,name LIMIT 201 OFFSET '+at,201)
 return {...emptyResult(''),programObjects:rows.slice(0,200).map(r=>({kind:text(r,'kind') as ProgramKind,name:text(r,'name'),table:text(r,'parent')||undefined,scope:text(r,'scope') as 'database'|'server'})),...(rows.length>200?{nextOffset:at+200}:{})}
}
async function mysqlContext(io:ProgramBackend,database:string,snapshot?:ProgramSnapshot){
 const current=(await io.query('SELECT @@SESSION.sql_mode AS sqlMode,@@SESSION.character_set_client AS charset,@@SESSION.collation_connection AS collation',1))[0]
 if(!current)throw programError('无法保留原始 SQL 创建上下文')
 if(snapshot){
  if(!snapshot.context.charset||snapshot.context.charset!==text(current,'charset'))throw programError('连接字符集与原始定义不同，无法安全替换')
  if(snapshot.context.databaseCollation){const db=(await io.query('SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='+lit(database)+' LIMIT 1',1))[0];if(text(db,'DEFAULT_COLLATION_NAME')!==snapshot.context.databaseCollation)throw programError('数据库排序规则已改变，无法保留例程上下文')}
 }
 return {current,apply:async()=>{
  await io.command('USE '+programIdentifier('mysql',database))
  if(snapshot){if(snapshot.context.hasSqlMode==='true')await io.command('SET SESSION sql_mode='+lit(snapshot.context.sqlMode||''));await io.command('SET SESSION collation_connection='+lit(sqlName(snapshot.context.collation!)))}
 },restore:async()=>{
  if(!snapshot)return
  try{await io.command('SET SESSION sql_mode='+lit(text(current,'sqlMode')));await io.command('SET SESSION collation_connection='+lit(sqlName(text(current,'collation'))))}
  catch{io.invalidate?.();throw Error('SESSION_CLOSED: 无法恢复连接 SQL 上下文，请重新连接')}
 }}
}
export async function executeServerProgram(engine:Exclude<ProgramEngine,'sqlite'>,op:ProgramOperation,context:OperationContext,io:ProgramBackend):Promise<ProgramResult>{
 checkAborted(context.signal)
 if(op.action==='program.list')return listServer(engine,op,io)
 const kind=op.action==='program.save'?op.draft?.kind:op.kind,name=op.action==='program.save'?op.draft?.name:op.entity
 programScope(engine,op.database,kind);programIdentifier(engine,name)
 const load=()=>engine==='clickhouse'?clickhouseLoad(op.database,kind,name,io):mysqlLoad(engine,op.database,kind,name,io)
 if(op.action==='program.load')return {...emptyResult(''),programDesign:await load()}
 requireWrite(context);programScope(engine,op.database,kind,true)
 if(io.transactionActive)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
 const actual=op.baseline?await load():undefined
 if(actual)verify(actual,op.baseline)
 if(op.action==='program.drop'){
  if(!actual?.droppable)throw programError('此特殊对象仅支持查看原始定义')
  await io.command(programDropSql(engine,op.database,kind,name));return emptyResult('程序对象已删除')
 }
 if(op.action!=='program.save')throw programError()
 const plan=programPlan(engine,op.database,op.draft,actual)
 if(plan.replacement&&op.allowReplace!==true)throw programError('替换正文需要确认原生重建语义')
 if(engine==='clickhouse'){
  // No OR REPLACE on a new object: server rejects an already existing target.
  await io.command(plan.statements[0]!);return emptyResult('程序对象已保存')
 }
 const creation=await mysqlContext(io,op.database,actual)
 try{
  await creation.apply()
  if(plan.statements.length===1){
   try{await io.command(plan.statements[0]!)}catch(error){
    if(!actual||!plan.replacement)throw error
    try{
     if(await mysqlExists(io,op.database,kind,name)){
      const remaining=await mysqlLoad(engine,op.database,kind,name,io)
      if(remaining.definition!==actual.definition)throw programError()
     }else await io.command((actual.prefix+actual.body+actual.suffix).replace(/^CREATE\b/i,'CREATE OR REPLACE'))
    }catch{throw Error('PROGRAM_PARTIAL: 原生替换未完成，请使用保留的原始 DDL 检查对象后再继续')}
    throw Error('PROGRAM_RESTORED: 新定义未创建；原始定义已保留或恢复，请修正 SQL 后重试')
   }
   return emptyResult('程序对象已保存')
  }
  await io.command(plan.statements[0]!)
  let created=false
  try{
   await io.command(plan.statements[1]!);created=true
   if(actual?.grants)await restoreMysqlGrants(io,actual)
  }catch{
   if(created)throw Error('PROGRAM_PARTIAL: 新定义已创建，但授权恢复未完成；请检查原生对象与授权后再继续')
   try{
    if(!actual||await mysqlExists(io,op.database,kind,name))throw programError()
    await io.command(actual.prefix+actual.body+actual.suffix)
    if(actual.grants)await restoreMysqlGrants(io,actual)
   }catch{throw Error('PROGRAM_PARTIAL: 原对象已删除，恢复未完成；请使用保留的原始 DDL 检查并恢复')}
   throw Error('PROGRAM_RESTORED: 新定义未创建；原始定义与授权已恢复。非事务重建期间可能存在短暂空缺')
  }
  return emptyResult('程序对象已保存')
 }finally{await creation.restore()}
}

function sqliteRows(db:DatabaseSync,sql:string,...parameters:(string|number)[]):Record<string,unknown>[]{
 const stmt=db.prepare(sql);stmt.setReadBigInts(true);const rows=stmt.all(...parameters)
 if(Buffer.byteLength(JSON.stringify(rows,(_key,v:unknown)=>typeof v==='bigint'?String(v):v))>2*1024*1024)throw programError('程序对象超过完整读取上限')
 return rows
}
function sqliteLoad(db:DatabaseSync,database:string,kind:ProgramKind,name:string):ProgramSnapshot{
 programScope('sqlite',database,kind);programIdentifier('sqlite',name)
 const row=sqliteRows(db,'SELECT sql,tbl_name FROM main.sqlite_schema WHERE type=? AND name=?',kind,name)[0]
 if(!row||typeof row.sql!=='string')throw programError('程序对象不存在')
 const input=snapshotBase('sqlite',database,kind,name,row.sql)
 input.context={schemaVersion:String(sqliteRows(db,'PRAGMA main.schema_version')[0]?.schema_version)}
 try{
  if(kind==='view')editable(input,splitView(row.sql))
  else{
   const ts=programTokens(row.sql),begin=ts.find(t=>t.kind==='word'&&t.word==='BEGIN'&&t.depth===0),end=[...ts].reverse().find(t=>t.kind==='word'&&t.word==='END'&&t.depth===0)
   if(!begin||!end||end.start<=begin.end)throw programError('无法无损解析原始定义')
   editable(input,row.sql.slice(begin.end,end.start).trim())
  }
 }catch{input.reason='PROGRAM_DESIGN: 无法无损解析原始定义'}
 if(kind==='view'){
  input.dependentTriggers=sqliteRows(db,"SELECT name,sql FROM main.sqlite_schema WHERE type='trigger' AND tbl_name=? ORDER BY name",name).map(r=>({name:text(r,'name'),sql:text(r,'sql')}))
  const dependencies=sqliteRows(db,"SELECT type,name,sql FROM main.sqlite_schema WHERE type IN ('view','trigger') AND name<>? AND tbl_name<>? ORDER BY type,name",name,name).filter(r=>{
   try{return programTokens(text(r,'sql')).some(t=>t.kind!=='string'&&t.value.toLowerCase()===name.toLowerCase())}catch{return true}
  }).map(r=>({kind:text(r,'type'),name:text(r,'name')}))
  input.context.dependencies=JSON.stringify(dependencies)
  const temporaryDependencies=sqliteRows(db,"SELECT type,name,tbl_name,sql FROM temp.sqlite_schema WHERE type IN ('view','trigger') ORDER BY type,name").filter(r=>{
   if(text(r,'tbl_name').toLowerCase()===name.toLowerCase())return true
   try{return programTokens(text(r,'sql')).some(t=>t.kind!=='string'&&t.value.toLowerCase()===name.toLowerCase())}catch{return true}
  }).map(r=>({kind:text(r,'type'),name:text(r,'name')}))
  input.context.temporaryDependencies=JSON.stringify(temporaryDependencies)
  if(temporaryDependencies.length){input.editable=false;input.droppable=false;input.reason='PROGRAM_DESIGN: 临时视图或触发器依赖此对象，请先使用原生 SQL 处理'}
  try{input.context.columns=JSON.stringify(db.prepare('SELECT * FROM '+programTarget('sqlite',database,kind,name)+' LIMIT 0').columns().map(c=>c.name))}
  catch{input.editable=false;input.reason='PROGRAM_DESIGN: 现有视图依赖无效，请使用原生 SQL 修复'}
 }
 return seal(input)
}
export function executeSqliteProgram(db:DatabaseSync,op:ProgramOperation,context:OperationContext,transactionActive=false):ProgramResult{
 checkAborted(context.signal)
 if(op.action==='program.list'){
  const kinds=op.kind?[op.kind]:programKinds('sqlite'),at=offset(op.offset);for(const kind of kinds)programScope('sqlite',op.database,kind)
  const rows=sqliteRows(db,"SELECT type,name,tbl_name FROM main.sqlite_schema WHERE type IN ("+kinds.map(()=>'?').join(',')+") AND name NOT LIKE 'sqlite_%' ORDER BY type,name LIMIT 201 OFFSET "+at,...kinds)
  return {...emptyResult(''),programObjects:rows.slice(0,200).map(r=>({kind:text(r,'type') as ProgramKind,name:text(r,'name'),table:text(r,'type')==='trigger'?text(r,'tbl_name'):undefined,scope:'database'})),...(rows.length>200?{nextOffset:at+200}:{})}
 }
 const kind=op.action==='program.save'?op.draft?.kind:op.kind,name=op.action==='program.save'?op.draft?.name:op.entity
 programScope('sqlite',op.database,kind);programIdentifier('sqlite',name)
 if(op.action==='program.load')return {...emptyResult(''),programDesign:sqliteLoad(db,op.database,kind,name)}
 requireWrite(context)
 if(transactionActive)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
 db.exec('BEGIN IMMEDIATE')
 try{
  const actual=op.baseline?sqliteLoad(db,op.database,kind,name):undefined
  if(actual)verify(actual,op.baseline)
  if(op.action==='program.drop'){
   if(!actual?.droppable)throw programError('此特殊对象仅支持查看原始定义')
   if(kind==='view'&&actual.context.dependencies!=='[]')throw programError('其他视图或触发器仍依赖此视图')
   db.exec(programDropSql('sqlite',op.database,kind,name))
  }else if(op.action==='program.save'){
   const plan=programPlan('sqlite',op.database,op.draft,actual)
   for(const sql of plan.statements)db.exec(sql)
   if(kind==='view'){
    const columns=JSON.stringify(db.prepare('SELECT * FROM '+programTarget('sqlite',op.database,kind,name)+' LIMIT 0').columns().map(c=>c.name))
    if(actual&&(actual.dependentTriggers?.length||actual.context.dependencies!=='[]')&&columns!==actual.context.columns)throw programError('存在依赖时必须保留原视图列名与顺序')
    for(const trigger of actual?.dependentTriggers||[])db.exec(trigger.sql)
    for(const r of sqliteRows(db,"SELECT name FROM main.sqlite_schema WHERE type='view' ORDER BY name"))db.prepare('SELECT * FROM '+programTarget('sqlite',op.database,'view',text(r,'name'))+' LIMIT 0')
   }
  }else throw programError()
  db.exec('COMMIT');return emptyResult(op.action==='program.drop'?'程序对象已删除':'程序对象已保存')
 }catch(error){db.exec('ROLLBACK');throw error}
}

import type {DatabaseKind} from './types'
import {designIdentifier,designLiteral,type TableKind} from './table-designer'
import {protectedDatabase} from './database-admin'

export type ProgramEngine='mysql'|'mariadb'|'sqlite'|'clickhouse'
export type ProgramKind='view'|'trigger'|'function'|'procedure'
export interface ProgramParameter{name:string;type:string;mode:'IN'|'OUT'|'INOUT'}
export interface ProgramDraft{
 kind:ProgramKind;name:string;body:string;parameters:ProgramParameter[];returns:string;
 table:string;timing:'BEFORE'|'AFTER'|'INSTEAD OF';event:'INSERT'|'UPDATE'|'DELETE';when:string;
 security:'INVOKER'|'DEFINER';deterministic:boolean;dataAccess:'CONTAINS SQL'|'NO SQL'|'READS SQL DATA'|'MODIFIES SQL DATA';comment:string;
 algorithm:'UNDEFINED'|'MERGE'|'TEMPTABLE';checkOption:'NONE'|'LOCAL'|'CASCADED';columns:string[]
}
export interface ProgramSummary{kind:ProgramKind;name:string;table?:string;scope?:'database'|'server'}
export interface ProgramGrant{user:string;host:string;privileges:string[];grantOption:boolean}
export interface ProgramSnapshot{
 engine:ProgramEngine;database:string;kind:ProgramKind;name:string;definition:string;body:string;
 /** Server-derived native clauses. Never trusted for execution until reread and equality checked. */
 prefix:string;suffix:string;context:Record<string,string>;revision:string;
 editable:boolean;droppable:boolean;reason?:string;grants?:ProgramGrant[];dependentTriggers?:{name:string;sql:string}[]
}
export type ProgramOperation=
 | {action:'program.list';database:string;kind?:ProgramKind;offset?:number}
 | {action:'program.load';database:string;entity:string;kind:ProgramKind}
 | {action:'program.save';database:string;draft:ProgramDraft;baseline?:ProgramSnapshot;allowReplace?:boolean;confirmed?:boolean}
 | {action:'program.drop';database:string;entity:string;kind:ProgramKind;baseline:ProgramSnapshot;confirmed?:boolean}
export interface ProgramPlan{statements:string[];replacement:boolean;transactional:boolean}
export const programActions=['program.list','program.load','program.save','program.drop'] as const
export const programError=(message='程序对象定义无效')=>Error('PROGRAM_DESIGN: '+message)
export function programKinds(kind:DatabaseKind|ProgramEngine):ProgramKind[]{
 return kind==='mysql'||kind==='mariadb'?['view','trigger','function','procedure']:kind==='sqlite'?['view','trigger']:kind==='clickhouse'?['view','function']:[]
}
export const programKindLabel=(kind:ProgramKind)=>({view:'视图',trigger:'触发器',function:'函数',procedure:'存储过程'})[kind]
export function programScope(engine:ProgramEngine,database:string,kind:ProgramKind,write=false){
 if(!programKinds(engine).includes(kind))throw programError('当前引擎不支持此程序对象')
 designIdentifier(engine,database)
 if(engine==='sqlite'&&database!=='main'||write&&(protectedDatabase(engine,database)||engine==='clickhouse'&&['system','information_schema'].includes(database.toLowerCase())))throw programError('不允许修改系统数据库')
}
export function programIdentifier(engine:ProgramEngine,name:string){return designIdentifier(engine,name)}
export function programTarget(engine:ProgramEngine,database:string,kind:ProgramKind,name:string){
 return engine==='clickhouse'&&kind==='function'?programIdentifier(engine,name):programIdentifier(engine,database)+'.'+programIdentifier(engine,name)
}
export function newProgramDraft(engine:ProgramEngine,kind:ProgramKind='view'):ProgramDraft{
 return {kind,name:'',body:kind==='view'?'SELECT 1 AS value':kind==='function'?(engine==='clickhouse'?'x + 1':'RETURN x + 1'):kind==='trigger'?(engine==='sqlite'?'SELECT 1;':'BEGIN\n  SET @dbex_value = 1;\nEND'):'BEGIN\n  SELECT 1 AS value;\nEND',parameters:kind==='function'?[{name:'x',type:'INT',mode:'IN'}]:[],returns:'INT',table:'',timing:'AFTER',event:'INSERT',when:'',security:'INVOKER',deterministic:kind==='function',dataAccess:kind==='function'?'NO SQL':'CONTAINS SQL',comment:'',algorithm:'UNDEFINED',checkOption:'NONE',columns:[]}
}

export interface ProgramToken{value:string;word:string;kind:'word'|'quoted'|'string'|'symbol';start:number;end:number;depth:number}
/** Lexical boundaries only; the database still parses SQL. Executable comments,
 * CLI delimiters and mode-dependent backslash quoting are deliberately rejected. */
export function programTokens(input:string):ProgramToken[]{
 if(typeof input!=='string'||input.length>256*1024||input.includes('\0'))throw programError()
 const result:ProgramToken[]=[];let depth=0
 for(let i=0;i<input.length;){
  const start=i,c=input[i]!
  if(/\s/.test(c)){i++;continue}
  if(c==='/'&&input[i+1]==='*'){
   if(input[i+2]==='!'||/m!/i.test(input.slice(i+2,i+4)))throw programError('不接受可执行注释或客户端 DELIMITER')
   const end=input.indexOf('*/',i+2);if(end<0)throw programError('SQL 引号、注释或括号未闭合');i=end+2;continue
  }
  if(c==='#'||c==='-'&&input[i+1]==='-'&&/\s/.test(input[i+2]??' ')){const end=input.indexOf('\n',i);i=end<0?input.length:end+1;continue}
  if(c==='\''||c==='"'||c==='`'||c==='['){
   const endQuote=c==='['?']':c;let value='',closed=false;i++
   for(;i<input.length;){const v=input[i]!
    if(v==='\\')throw programError('请用重复引号转义，避免反斜杠与 SQL 模式歧义')
    if(v===endQuote){if(c!=='['&&input[i+1]===endQuote){value+=v;i+=2;continue}i++;closed=true;break}
    value+=v;i++
   }
   if(!closed)throw programError('SQL 引号、注释或括号未闭合')
   result.push({value,word:value.toUpperCase(),kind:c==='\''?'string':'quoted',start,end:i,depth});continue
  }
  if(/[A-Za-z0-9_$\u0080-\uffff]/.test(c)){
   i++;while(i<input.length&&/[A-Za-z0-9_$\u0080-\uffff]/.test(input[i]!))i++
   const value=input.slice(start,i),word=value.toUpperCase();if(word==='DELIMITER')throw programError('不接受可执行注释或客户端 DELIMITER')
   result.push({value,word,kind:'word',start,end:i,depth});continue
  }
  if(c==='(')result.push({value:c,word:c,kind:'symbol',start,end:++i,depth:depth++})
  else if(c===')'){if(--depth<0)throw programError('SQL 引号、注释或括号未闭合');result.push({value:c,word:c,kind:'symbol',start,end:++i,depth})}
  else {if(c==='\\')throw programError('请用重复引号转义，避免反斜杠与 SQL 模式歧义');result.push({value:c,word:c,kind:'symbol',start,end:++i,depth})}
 }
 if(depth)throw programError('SQL 引号、注释或括号未闭合')
 return result
}
function withoutEndSemicolon(input:string){const tokens=programTokens(input.trim());if(!tokens.length)throw programError('请输入 SQL 定义');const last=tokens.at(-1)!;return last.value===';'?input.trim().slice(0,last.start).trim():input.trim()}
export function programBody(engine:ProgramEngine,kind:ProgramKind,input:string):string{
 const sql=withoutEndSemicolon(input),tokens=programTokens(sql),first=tokens[0]
 if(!first)throw programError('请输入 SQL 定义')
 if(kind==='view'){
  if(first.kind!=='word'||!['SELECT','WITH'].includes(first.word)||tokens.some(t=>t.value===';'||t.kind==='word'&&['OUTFILE','DUMPFILE','FORMAT','INTO'].includes(t.word)))throw programError('视图定义需要单条 SELECT 或 WITH 查询')
  return sql
 }
 if(engine==='clickhouse'){
  if(kind!=='function'||tokens.some(t=>t.value===';'||t.kind==='word'&&['CREATE','DROP','ALTER','GRANT','REVOKE','ENGINE'].includes(t.word)))throw programError('ClickHouse 函数需要一个 SQL 表达式')
  return sql
 }
 if(engine==='sqlite'){
  if(kind!=='trigger')throw programError('当前引擎不支持此程序对象')
  let cases=0,start=true
  for(const token of tokens){
   if(token.kind==='word'&&token.word==='CASE')cases++
   else if(token.kind==='word'&&token.word==='END'){if(--cases<0)throw programError('触发器正文只能包含受支持的 DML 语句')}
   if(start){if(token.kind!=='word'||!['SELECT','INSERT','UPDATE','DELETE','REPLACE'].includes(token.word))throw programError('触发器正文只能包含受支持的 DML 语句');start=false}
   if(token.value===';'&&cases===0)start=true
   if(token.kind==='word'&&['ATTACH','DETACH','PRAGMA','VACUUM','CREATE','ALTER','DROP','BEGIN','COMMIT','ROLLBACK'].includes(token.word))throw programError('触发器正文只能包含受支持的 DML 语句')
  }
  if(cases)throw programError('SQL 引号、注释或括号未闭合')
  return sql+';'
 }
 if(first.kind!=='word')throw programError()
 if(first.word!=='BEGIN'){
  if(!['RETURN','SET','INSERT','UPDATE','DELETE','REPLACE','SELECT','CALL','SIGNAL'].includes(first.word)||tokens.some(t=>t.value===';'))throw programError('请输入单条语句或完整 BEGIN END 正文')
  if(kind==='function'&&first.word!=='RETURN')throw programError('函数正文需要 RETURN 或 BEGIN END')
  return sql
 }
 const stack:string[]=[];let start=true
 for(let i=0;i<tokens.length;i++){
  const token=tokens[i]!,word=token.kind==='word'?token.word:''
  if(word==='BEGIN'){stack.push('BEGIN');start=true;continue}
  if(word==='CASE'){stack.push('CASE');start=false;continue}
  if(start&&['IF','WHILE','LOOP','REPEAT'].includes(word)){stack.push(word);start=false;continue}
  if(word==='END'){
   const open=stack.pop();if(!open)throw programError('请输入单条语句或完整 BEGIN END 正文')
   const next=tokens[i+1]?.word
   if(['IF','WHILE','LOOP','REPEAT'].includes(open)){if(next!==open)throw programError('请输入单条语句或完整 BEGIN END 正文');i++}
   else if(open==='CASE'&&next==='CASE')i++
   if(!stack.length&&i!==tokens.length-1)throw programError('程序正文之后不能附加其他语句')
   start=false;continue
  }
  if(word==='THEN'||word==='ELSE'||word==='DO'||token.value===';'){start=true;continue}
  start=false
 }
 if(stack.length)throw programError('请输入单条语句或完整 BEGIN END 正文')
 return sql
}
function routineType(input:string):string{
 if(typeof input!=='string'||input.length>4096)throw programError('例程参数类型无效')
 const type=input.trim(),m=/^(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|DECIMAL|NUMERIC|FLOAT|DOUBLE|REAL|BOOLEAN|BOOL|BIT|CHAR|VARCHAR|BINARY|VARBINARY|TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT|TINYBLOB|BLOB|MEDIUMBLOB|LONGBLOB|DATE|TIME|DATETIME|TIMESTAMP|YEAR|JSON|ENUM|SET|GEOMETRY|POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)(?:\s*\(([^]*)\))?((?:\s+(?:UNSIGNED|ZEROFILL|CHARACTER\s+SET\s+[A-Za-z0-9_]+|COLLATE\s+[A-Za-z0-9_]+))*)$/i.exec(type)
 if(!m)throw programError('例程参数类型无效')
 if(m[2]!==undefined){
  if(['ENUM','SET'].includes(m[1]!.toUpperCase())){const ts=programTokens(m[2]);if(!ts.length||ts.some((t,i)=>i%2===0?t.kind!=='string':t.value!==',')||ts.length%2===0)throw programError('例程参数类型无效')}
  else if(!/^\s*\d+\s*(?:,\s*\d+\s*)?$/.test(m[2]))throw programError('例程参数类型无效')
 }
 return type
}
function parameters(engine:ProgramEngine,input:ProgramParameter[],kind:ProgramKind){
 if(!Array.isArray(input)||input.length>256||input.some(p=>!p||typeof p!=='object')||new Set(input.map(p=>p.name.toLowerCase())).size!==input.length)throw programError('例程参数无效')
 return input.map(p=>{const name=programIdentifier(engine,p.name);if(engine==='clickhouse')return name;if(!['IN','OUT','INOUT'].includes(p.mode)||kind==='function'&&p.mode!=='IN')throw programError('例程参数无效');return (kind==='procedure'?p.mode+' ':'')+name+' '+routineType(p.type)}).join(', ')
}
export function compileProgramCreate(engine:ProgramEngine,database:string,draft:ProgramDraft):string{
 if(!draft||typeof draft!=='object')throw programError()
 programScope(engine,database,draft.kind,true)
 const target=programTarget(engine,database,draft.kind,draft.name),body=programBody(engine,draft.kind,draft.body)
 if(draft.kind==='view'){
  if(!Array.isArray(draft.columns)||draft.columns.length>500||new Set(draft.columns.map(n=>n.toLowerCase())).size!==draft.columns.length)throw programError('视图列名无效')
  const names=draft.columns.length?' ('+draft.columns.map(n=>programIdentifier(engine,n)).join(', ')+')':''
  if(engine==='mysql'||engine==='mariadb'){
   if(!['UNDEFINED','MERGE','TEMPTABLE'].includes(draft.algorithm)||!['INVOKER','DEFINER'].includes(draft.security)||!['NONE','LOCAL','CASCADED'].includes(draft.checkOption))throw programError()
   return 'CREATE ALGORITHM='+draft.algorithm+' SQL SECURITY '+draft.security+' VIEW '+target+names+' AS\n'+body+(draft.checkOption==='NONE'?'':'\nWITH '+draft.checkOption+' CHECK OPTION')
  }
  return 'CREATE VIEW '+target+names+(engine==='clickhouse'?' SQL SECURITY INVOKER':'')+' AS\n'+body
 }
 if(draft.kind==='trigger'){
  if(!['BEFORE','AFTER','INSTEAD OF'].includes(draft.timing)||engine!=='sqlite'&&draft.timing==='INSTEAD OF'||!['INSERT','UPDATE','DELETE'].includes(draft.event))throw programError('触发器属性无效')
  const table=engine==='sqlite'?programIdentifier(engine,draft.table):programIdentifier(engine,database)+'.'+programIdentifier(engine,draft.table)
  let when=''
  if(draft.when){if(engine!=='sqlite')throw programError('触发器属性无效');const ts=programTokens(draft.when);if(!ts.length||ts.some(t=>t.value===';'||t.kind==='word'&&['BEGIN','END'].includes(t.word)))throw programError('触发器条件无效');when=' WHEN ('+draft.when+')'}
  return 'CREATE TRIGGER '+target+' '+draft.timing+' '+draft.event+' ON '+table+' FOR EACH ROW'+when+(engine==='sqlite'?'\nBEGIN\n'+body+'\nEND':'\n'+body)
 }
 const args=parameters(engine,draft.parameters,draft.kind)
 if(engine==='clickhouse')return 'CREATE FUNCTION '+target+' AS ('+args+') -> '+body
 if(!['INVOKER','DEFINER'].includes(draft.security)||typeof draft.deterministic!=='boolean'||!['CONTAINS SQL','NO SQL','READS SQL DATA','MODIFIES SQL DATA'].includes(draft.dataAccess))throw programError()
 return 'CREATE '+draft.kind.toUpperCase()+' '+target+' ('+args+')'+(draft.kind==='function'?' RETURNS '+routineType(draft.returns):'')+'\n'+(draft.deterministic?'DETERMINISTIC':'NOT DETERMINISTIC')+'\n'+draft.dataAccess+'\nSQL SECURITY '+draft.security+'\nCOMMENT '+designLiteral(draft.comment,2048)+'\n'+body
}
export function programDropSql(engine:ProgramEngine,database:string,kind:ProgramKind,name:string){programScope(engine,database,kind,true);return 'DROP '+kind.toUpperCase()+' '+programTarget(engine,database,kind,name)}
export function programPlan(engine:ProgramEngine,database:string,draft:ProgramDraft,baseline?:ProgramSnapshot):ProgramPlan{
 if(!baseline)return {statements:[compileProgramCreate(engine,database,draft)],replacement:false,transactional:engine==='sqlite'}
 programScope(engine,database,draft.kind,true)
 if(!baseline.editable||baseline.engine!==engine||baseline.database!==database||baseline.kind!==draft.kind||baseline.name!==draft.name)throw programError('现有对象属性受保护，请先重新加载')
 const body=programBody(engine,draft.kind,draft.body),native=baseline.prefix+body+baseline.suffix
 if(!/^CREATE\b/i.test(native))throw programError()
 if(engine==='mysql'&&draft.kind==='view')return {statements:[native.replace(/^CREATE\b/i,'ALTER')],replacement:false,transactional:false}
 if(engine==='mariadb'||engine==='clickhouse')return {statements:[native.replace(/^CREATE\b/i,'CREATE OR REPLACE')],replacement:engine==='mariadb'&&draft.kind!=='view',transactional:false}
 return {statements:[programDropSql(engine,database,draft.kind,draft.name),native],replacement:engine!=='sqlite',transactional:engine==='sqlite'}
}

/** Keep the native target/header while replacing only a proven body span. */
export function splitNativeProgram(engine:ProgramEngine,database:string,kind:ProgramKind,name:string,definition:string,body:string):{prefix:string;suffix:string}{
 const tokens=programTokens(definition),keyword=tokens.findIndex(t=>t.kind==='word'&&t.word===kind.toUpperCase()),first=tokens[keyword+1]
 if(keyword<0||!first||!['word','quoted'].includes(first.kind))throw programError('无法无损解析原始定义')
 let last=first,actual=first.value
 if(tokens[keyword+2]?.value==='.'){
  const second=tokens[keyword+3];if(!second||!['word','quoted'].includes(second.kind)||first.value!==database)throw programError('无法无损解析原始定义');last=second;actual=second.value
 }
 if(actual!==name)throw programError('无法无损解析原始定义')
 let bodyStart=definition.lastIndexOf(body)
 if(!body||bodyStart<last.end)throw programError('无法无损解析原始定义')
 const rawPrefix=definition.slice(0,bodyStart),suffix=definition.slice(bodyStart+body.length)
 const prefix=rawPrefix.slice(0,first.start)+programTarget(engine,database,kind,name)+rawPrefix.slice(last.end)
 return {prefix,suffix}
}

import {databaseEncodingClause,validateDatabaseName,normalizeDatabaseEncoding,type DatabaseEncoding,type DatabaseCreationOptions} from './database-admin'
import {isMysqlFamily} from './relational-capabilities'
import type {DatabaseKind} from './types'
import {compileDesignExpression} from './design-expression'
import {clickHouseType,clickHouseCodec,clickHouseEngines,clickHouseEngineClause,type ClickHouseDesignOptions} from './clickhouse-design'
export type TableKind='mysql'|'mariadb'|'sqlite'|'clickhouse'
export type ColumnDefault='none'|'null'|'literal'|'current-timestamp'|'expression'
export interface TableColumnDraft{
 name:string;type:string;parameters:string;nullable:boolean;key:boolean;autoIncrement:boolean;unsigned:boolean;defaultMode:ColumnDefault;defaultValue:string;comment:string
 enumValues?:string[];charset?:string;collation?:string;onUpdate?:'none'|'current-timestamp';generatedMode?:'none'|'virtual'|'stored'|'materialized'|'alias';generatedExpression?:string;codec?:string
}
export interface TableDraft{name:string;columns:TableColumnDraft[];engine?:string;encoding?:DatabaseEncoding;comment?:string;clickhouse?:ClickHouseDesignOptions}
export const tableKinds=['mysql','mariadb','sqlite','clickhouse'] as const
export function supportsTableDesigner(kind:DatabaseKind):kind is TableKind{return tableKinds.includes(kind as TableKind)}
const mysqlTypes=['BIGINT','INT','SMALLINT','MEDIUMINT','TINYINT','DECIMAL','NUMERIC','FLOAT','DOUBLE','BOOLEAN','CHAR','VARCHAR','BINARY','VARBINARY','TEXT','TINYTEXT','MEDIUMTEXT','LONGTEXT','BLOB','TINYBLOB','MEDIUMBLOB','LONGBLOB','DATE','DATETIME','TIMESTAMP','TIME','YEAR','JSON','BIT','ENUM','SET']
const sqliteTypes=['INTEGER','TEXT','REAL','NUMERIC','BLOB']
const clickHouseTypes=['UInt8','UInt16','UInt32','UInt64','UInt128','UInt256','Int8','Int16','Int32','Int64','Int128','Int256','Float32','Float64','Decimal','Decimal32','Decimal64','Decimal128','Decimal256','String','FixedString','Date','Date32','DateTime','DateTime64','UUID','IPv4','IPv6','Bool','Array','Map','Tuple','LowCardinality']
export const tableTypes=(kind:TableKind)=>kind==='sqlite'?sqliteTypes:kind==='clickhouse'?clickHouseTypes:mysqlTypes
export const integerType=(kind:TableKind,type:string)=>isMysqlFamily(kind)?['BIGINT','INT','SMALLINT','MEDIUMINT','TINYINT'].includes(type):kind==='sqlite'?type==='INTEGER':/^(?:U?Int)(?:8|16|32|64|128|256)$/.test(type)
export const numericType=(kind:TableKind,type:string)=>integerType(kind,type)||['DECIMAL','NUMERIC','FLOAT','DOUBLE','REAL','BOOLEAN','YEAR','BIT','Decimal','Float32','Float64','Bool'].includes(type)
export function typeParameters(kind:TableKind,type:string):{defaultValue:string;placeholder:string}|undefined{
 if(isMysqlFamily(kind)){
  if(['VARCHAR','VARBINARY','CHAR','BINARY'].includes(type))return {defaultValue:type==='VARCHAR'||type==='VARBINARY'?'255':'1',placeholder:'255'}
  if(['DECIMAL','NUMERIC'].includes(type))return {defaultValue:'18,2',placeholder:'18,2'}
  if(['DATETIME','TIMESTAMP','TIME','BIT'].includes(type))return {defaultValue:type==='BIT'?'1':'',placeholder:type==='BIT'?'1':'0–6'}
 }
 if(kind==='clickhouse'){
  if(['Array','LowCardinality'].includes(type))return {defaultValue:'String',placeholder:'String'}
  if(type==='Map')return {defaultValue:'String, UInt64',placeholder:'String, UInt64'}
  if(type==='Tuple')return {defaultValue:'String, UInt64',placeholder:'String, UInt64'}
  if(/^Decimal(?:32|64|128|256)$/.test(type))return {defaultValue:'2',placeholder:'scale'}
  if(type==='Decimal')return {defaultValue:'18,2',placeholder:'18,2'}
  if(type==='FixedString')return {defaultValue:'16',placeholder:'16'}
  if(type==='DateTime64')return {defaultValue:'3',placeholder:'0–9'}
 }
}
export function newTableColumn(kind:TableKind,name='',primary=false):TableColumnDraft{
 return {name,type:kind==='sqlite'?'INTEGER':kind==='clickhouse'?'UInt64':'BIGINT',parameters:'',nullable:!primary,key:primary,autoIncrement:primary&&kind!=='clickhouse',unsigned:false,defaultMode:'none',defaultValue:'',comment:''}
}
const bad=(message='表或字段定义无效')=>Error('TABLE_DESIGN: '+message)
export function designIdentifier(kind:TableKind,value:unknown){
 if(typeof value!=='string'||!value.trim()||value!==value.trim()||[...value].length>(isMysqlFamily(kind)?64:200)||/[\u0000-\u001f\u007f\\]/.test(value))throw bad()
 if(kind==='sqlite'&&value.toLowerCase().startsWith('sqlite_'))throw bad()
 const q=isMysqlFamily(kind)?String.fromCharCode(96):'"'
 return q+value.replaceAll(q,q+q)+q
}
export function designLiteral(value:unknown,max:number){
 if(typeof value!=='string'||value.length>max||/[\u0000-\u001f\u007f\\]/.test(value))throw bad('默认值或注释包含不支持的字符')
 return "'"+value.replaceAll("'","''")+"'"
}
function columnType(kind:TableKind,c:TableColumnDraft){
 if(!tableTypes(kind).includes(c.type)||typeof c.parameters!=='string'||c.parameters.length>512)throw bad('字段类型或长度无效')
 if(kind==='clickhouse')return clickHouseType(c.type+(c.parameters.trim()?'('+c.parameters.trim()+')':''))
 if(isMysqlFamily(kind)&&['ENUM','SET'].includes(c.type)){
  if(c.parameters||!Array.isArray(c.enumValues)||!c.enumValues.length||c.enumValues.some(v=>typeof v!=='string')||new Set(c.enumValues).size!==c.enumValues.length||c.type==='SET'&&c.enumValues.length>64)throw bad('枚举值无效')
  return c.type+'('+c.enumValues.map(v=>designLiteral(v,4096)).join(', ')+')'
 }
 const p=c.parameters.trim(),spec=typeParameters(kind,c.type)
 if(!spec){if(p)throw bad('字段类型或长度无效');return c.type}
 if(['DECIMAL','NUMERIC','Decimal'].includes(c.type)){
  const m=p.match(/^(\d{1,2})\s*,\s*(\d{1,2})$/)
  if(!m)throw bad('字段类型或长度无效')
  const precision=Number(m[1]),scale=Number(m[2]),maxPrecision=65,maxScale=kind==='mysql'?30:kind==='mariadb'?38:precision
  if(precision<1||precision>maxPrecision||scale>precision||scale>maxScale)throw bad('字段类型或长度无效')
  return c.type+'('+precision+','+scale+')'
 }
 const optional=['DATETIME','TIMESTAMP','TIME'].includes(c.type)
 if(optional&&!p)return c.type
 const n=Number(p),max=c.type==='DateTime64'?9:optional?6:c.type==='BIT'?64:['CHAR','BINARY'].includes(c.type)?255:c.type==='FixedString'?1048576:65535
 if(!/^\d+$/.test(p)||!Number.isInteger(n)||n<(optional||c.type==='DateTime64'?0:1)||n>max)throw bad('字段类型或长度无效')
 return c.type+'('+n+')'
}
function defaultClause(kind:TableKind,c:TableColumnDraft){
 if(c.defaultMode==='none')return ''
 if(c.autoIncrement)throw bad('自增字段不能设置默认值')
 if(c.defaultMode==='null'){
  if(!c.nullable||c.key)throw bad('非空字段不能默认 NULL')
  return ' DEFAULT NULL'
 }
 if(c.defaultMode==='current-timestamp'){
  if(isMysqlFamily(kind)&&!['DATETIME','TIMESTAMP'].includes(c.type)||kind==='clickhouse'&&!['DateTime','DateTime64'].includes(c.type))throw bad('字段类型不支持当前时间默认值')
  return kind==='clickhouse'?' DEFAULT now()':' DEFAULT CURRENT_TIMESTAMP'+(isMysqlFamily(kind)&&c.parameters?'('+c.parameters+')':'')
 }
 if(c.defaultMode==='expression')return ' DEFAULT '+(kind==='clickhouse'?compileDesignExpression(kind,c.defaultValue):'('+compileDesignExpression(kind,c.defaultValue)+')')
 if(c.defaultMode!=='literal')throw bad()
 if(numericType(kind,c.type)){
  const value=c.defaultValue
  if(value.length>100||! /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)||(['BOOLEAN','Bool','BIT'].includes(c.type)&&c.type!=='BIT'&&!['0','1'].includes(value))||integerType(kind,c.type)&&! /^[+-]?\d+$/.test(value))throw bad('数字默认值无效')
  return ' DEFAULT '+value
 }
 if(isMysqlFamily(kind)&&['JSON','TEXT','TINYTEXT','MEDIUMTEXT','LONGTEXT','BLOB','TINYBLOB','MEDIUMBLOB','LONGBLOB','BINARY','VARBINARY'].includes(c.type)||kind==='sqlite'&&c.type==='BLOB')throw bad('此字段类型的字面量默认值请使用 SQL 编辑器')
 return ' DEFAULT '+designLiteral(c.defaultValue,4096)
}
/** Produce one explicitly scoped CREATE TABLE statement from a bounded
 * structured definition. Expressions and engine arguments are compiled separately. */
export function createTableSql(kind:TableKind,database:string,input:unknown,metadata?:DatabaseCreationOptions){
 if(!supportsTableDesigner(kind)||!input||typeof input!=='object'||Array.isArray(input))throw bad()
 if(isMysqlFamily(kind))validateDatabaseName(kind,database)
 else if(kind==='sqlite'&&database!=='main'||kind==='clickhouse'&&['system','information_schema'].includes(database.toLowerCase()))throw bad('不允许操作此数据库')
 const d=input as TableDraft
 const name=designIdentifier(kind,d.name),db=designIdentifier(kind,database)
 if(!Array.isArray(d.columns)||!d.columns.length||d.columns.length>500)throw bad('至少需要一个字段')
 const keys=new Set<string>(),names=new Set<string>()
 for(const c of d.columns){
  if(!c||typeof c!=='object'||Array.isArray(c)||typeof c.name!=='string'||typeof c.type!=='string'||typeof c.parameters!=='string'||typeof c.nullable!=='boolean'||typeof c.key!=='boolean'||typeof c.autoIncrement!=='boolean'||typeof c.unsigned!=='boolean'||typeof c.defaultValue!=='string'||typeof c.comment!=='string')throw bad()
  const n=c.name.toLowerCase();designIdentifier(kind,c.name)
  if(names.has(n))throw bad('字段名称重复')
  names.add(n)
  if(c.key)keys.add(c.name)
  if(c.key&&c.nullable)throw bad('主键或排序键不能允许 NULL')
  if(c.unsigned&&(!isMysqlFamily(kind)||!integerType(kind,c.type)&&!['DECIMAL','NUMERIC','FLOAT','DOUBLE'].includes(c.type)))throw bad('字段类型不支持 UNSIGNED')
 }
 const auto=d.columns.filter(c=>c.autoIncrement)
 if(auto.length>1||auto.length&&(!auto[0]!.key||!integerType(kind,auto[0]!.type)||kind==='clickhouse'||kind==='sqlite'&&keys.size!==1||kind!=='sqlite'&&[...keys][0]!==auto[0]!.name))throw bad('自增字段必须是唯一的自增主键首列')
 const definitions=d.columns.map(c=>designColumnSql(kind,c))
 const keyNames=[...keys].map(n=>designIdentifier(kind,n))
 if(kind!=='clickhouse'&&keyNames.length&&!(kind==='sqlite'&&auto.length))definitions.push('  PRIMARY KEY ('+keyNames.join(', ')+')')
 let sql='CREATE TABLE '+db+'.'+name+' (\n'+definitions.join(',\n')+'\n)'
 if(isMysqlFamily(kind)){
  const engine=d.engine
  if(engine){if(typeof engine!=='string'||!['innodb','myisam','aria','memory'].includes(engine.toLowerCase())||metadata&&!metadata.engines.includes(engine))throw bad('服务器不支持所选存储引擎');sql+=' ENGINE='+engine}
  sql+=databaseEncodingClause(d.encoding,metadata)
  if(d.comment)sql+=' COMMENT='+designLiteral(d.comment,2048)
 }else if(kind==='clickhouse'){
  if(d.encoding&&Object.keys(normalizeDatabaseEncoding(d.encoding)).length)throw bad()
  const engine=d.engine||'MergeTree'
  if(!clickHouseEngines.includes(engine))throw bad('服务器不支持所选存储引擎')
  sql+=' ENGINE='+clickHouseEngineClause(engine,d.clickhouse,d.columns)+' ORDER BY '+(d.clickhouse?.orderExpression?compileDesignExpression(kind,d.clickhouse.orderExpression):keyNames.length?'('+keyNames.join(', ')+')':'tuple()')
  if(d.comment)sql+=' COMMENT '+designLiteral(d.comment,2048)
 }else if(d.engine||d.comment||d.encoding&&Object.keys(normalizeDatabaseEncoding(d.encoding)).length)throw bad()
 if(sql.length>128*1024)throw bad()
 return sql
}

export function designColumnSql(kind:TableKind,c:TableColumnDraft){
  let type=columnType(kind,c)
  if(kind==='clickhouse'&&c.nullable){if(/^(?:Array|Map|Tuple)\(/.test(type))throw bad('该复合类型不能直接设为 Nullable');type=type.startsWith('LowCardinality(')?'LowCardinality(Nullable('+type.slice(15,-1)+'))':'Nullable('+type+')'}
  let line='  '+designIdentifier(kind,c.name)+' '+type
  if(c.charset||c.collation){
   if(!isMysqlFamily(kind)||!['CHAR','VARCHAR','TEXT','TINYTEXT','MEDIUMTEXT','LONGTEXT','ENUM','SET'].includes(c.type))throw bad('字符集只适用于文本字段')
   for(const value of [c.charset,c.collation])if(value!==undefined&&value!==''&&(typeof value!=='string'||!/^[A-Za-z0-9_]{1,128}$/.test(value)))throw bad('字符集参数无效')
   if(c.charset)line+=' CHARACTER SET '+c.charset
   if(c.collation)line+=' COLLATE '+c.collation
  }
  if(c.unsigned)line+=' UNSIGNED'
  const generated=c.generatedMode&&c.generatedMode!=='none'
  if(generated){
   if(c.autoIncrement||c.key||c.defaultMode!=='none'||c.onUpdate&&c.onUpdate!=='none')throw bad('生成字段不能同时设置主键、自增或默认值')
   const expression=compileDesignExpression(kind,c.generatedExpression)
   if(kind==='clickhouse'){if(!['materialized','alias'].includes(c.generatedMode!))throw bad();line+=' '+c.generatedMode!.toUpperCase()+' '+expression}
   else{if(!['virtual','stored'].includes(c.generatedMode!))throw bad();line+=' GENERATED ALWAYS AS ('+expression+') '+c.generatedMode!.toUpperCase()}
  }
  if(kind==='mariadb'&&generated&&!c.nullable)throw bad('MariaDB 生成字段不能直接设置 NOT NULL，请使用 CHECK 约束')
  if(kind==='sqlite'&&c.autoIncrement)line+=' PRIMARY KEY AUTOINCREMENT'
  else if(kind!=='clickhouse'&&!(kind==='mariadb'&&generated))line+=c.nullable?' NULL':' NOT NULL'
  if(isMysqlFamily(kind)&&c.autoIncrement)line+=' AUTO_INCREMENT'
  if(!generated)line+=defaultClause(kind,c)
  if(c.onUpdate&&c.onUpdate!=='none'){
   if(!isMysqlFamily(kind)||c.onUpdate!=='current-timestamp'||!['DATETIME','TIMESTAMP'].includes(c.type))throw bad('ON UPDATE 只适用于时间字段')
   line+=' ON UPDATE CURRENT_TIMESTAMP'+(c.parameters?'('+c.parameters+')':'')
  }
  if(c.comment){if(kind==='sqlite')throw bad('此数据库不支持字段注释');line+=' COMMENT '+designLiteral(c.comment,1024)}
  if(c.codec){if(kind!=='clickhouse'||c.generatedMode==='alias')throw bad('此字段不支持压缩编码');line+=' CODEC('+clickHouseCodec(c.codec)+')'}
  return line
}

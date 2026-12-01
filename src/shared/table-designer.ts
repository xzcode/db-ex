import {databaseEncodingClause,validateDatabaseName,normalizeDatabaseEncoding,type DatabaseEncoding,type DatabaseCreationOptions} from './database-admin'
import {isMysqlFamily} from './relational-capabilities'
import type {DatabaseKind} from './types'
export type TableKind='mysql'|'mariadb'|'sqlite'|'clickhouse'
export type ColumnDefault='none'|'null'|'literal'|'current-timestamp'
export interface TableColumnDraft{
 name:string;type:string;parameters:string;nullable:boolean;key:boolean;autoIncrement:boolean;unsigned:boolean;defaultMode:ColumnDefault;defaultValue:string;comment:string
}
export interface TableDraft{name:string;columns:TableColumnDraft[];engine?:string;encoding?:DatabaseEncoding;comment?:string}
export const tableKinds=['mysql','mariadb','sqlite','clickhouse'] as const
export function supportsTableDesigner(kind:DatabaseKind):kind is TableKind{return tableKinds.includes(kind as TableKind)}
const mysqlTypes=['BIGINT','INT','SMALLINT','MEDIUMINT','TINYINT','DECIMAL','NUMERIC','FLOAT','DOUBLE','BOOLEAN','CHAR','VARCHAR','BINARY','VARBINARY','TEXT','TINYTEXT','MEDIUMTEXT','LONGTEXT','BLOB','TINYBLOB','MEDIUMBLOB','LONGBLOB','DATE','DATETIME','TIMESTAMP','TIME','YEAR','JSON','BIT']
const sqliteTypes=['INTEGER','TEXT','REAL','NUMERIC','BLOB']
const clickHouseTypes=['UInt8','UInt16','UInt32','UInt64','UInt128','UInt256','Int8','Int16','Int32','Int64','Int128','Int256','Float32','Float64','Decimal','String','FixedString','Date','Date32','DateTime','DateTime64','UUID','IPv4','IPv6','Bool']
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
 if(!tableTypes(kind).includes(c.type)||typeof c.parameters!=='string'||c.parameters.length>30)throw bad('字段类型或长度无效')
 const p=c.parameters.trim(),spec=typeParameters(kind,c.type)
 if(!spec){if(p)throw bad('字段类型或长度无效');return c.type}
 if(['DECIMAL','NUMERIC','Decimal'].includes(c.type)){
  const m=p.match(/^(\d{1,2})\s*,\s*(\d{1,2})$/)
  if(!m)throw bad('字段类型或长度无效')
  const precision=Number(m[1]),scale=Number(m[2]),maxPrecision=kind==='clickhouse'?76:65,maxScale=kind==='mysql'?30:kind==='mariadb'?38:precision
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
  return kind==='clickhouse'?' DEFAULT now()':' DEFAULT CURRENT_TIMESTAMP'
 }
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
 * structured definition. No free-form SQL expressions or engine arguments. */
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
  if(!['MergeTree','ReplacingMergeTree'].includes(engine))throw bad('服务器不支持所选存储引擎')
  sql+=' ENGINE='+engine+' ORDER BY '+(keyNames.length?'('+keyNames.join(', ')+')':'tuple()')
  if(d.comment)sql+=' COMMENT '+designLiteral(d.comment,2048)
 }else if(d.engine||d.comment||d.encoding&&Object.keys(normalizeDatabaseEncoding(d.encoding)).length)throw bad()
 if(sql.length>128*1024)throw bad()
 return sql
}

export function designColumnSql(kind:TableKind,c:TableColumnDraft){
  let type=columnType(kind,c)
  if(kind==='clickhouse'&&c.nullable)type='Nullable('+type+')'
  let line='  '+designIdentifier(kind,c.name)+' '+type
  if(c.unsigned)line+=' UNSIGNED'
  if(kind==='sqlite'&&c.autoIncrement)line+=' PRIMARY KEY AUTOINCREMENT'
  else if(kind!=='clickhouse')line+=c.nullable?' NULL':' NOT NULL'
  if(isMysqlFamily(kind)&&c.autoIncrement)line+=' AUTO_INCREMENT'
  line+=defaultClause(kind,c)
  if(c.comment){if(kind==='sqlite')throw bad('此数据库不支持字段注释');line+=' COMMENT '+designLiteral(c.comment,1024)}
  return line
}

import { isMysqlFamily } from './relational-capabilities'
import type { DatabaseKind } from './types'
const mysqlSystem = new Set(['information_schema','performance_schema','mysql','sys'])
const mongoSystem = new Set(['admin','config','local'])
export function protectedDatabase(kind:DatabaseKind,name:string):boolean {
  return (kind==='mongodb'?mongoSystem:isMysqlFamily(kind)?mysqlSystem:new Set<string>()).has(name.toLowerCase())
}
/** A conservative, portable naming subset for creating user databases.
 * Existing object names are quoted separately by the engine's driver. */
export function validateDatabaseName(kind:'mysql'|'mariadb'|'mongodb',value:unknown):string {
  if(typeof value!=='string'||!value||value!==value.trim()||/[\u0000-\u001f\u007f]/.test(value))throw new Error('INVALID_DATABASE: 数据库名称无效')
  const bytes=new TextEncoder().encode(value).length
  if(kind==='mongodb' ? bytes>63||/[\s./\\ "$*<>:|?]/.test(value) : [...value].length>64||/[./\\\x60]/.test(value)||value.endsWith(' '))throw new Error('INVALID_DATABASE: 数据库名称无效')
  if(protectedDatabase(kind,value))throw new Error('PROTECTED_DATABASE: 不允许新建或删除系统数据库')
  return value
}
export function validateInitialCollection(value:unknown):string{
  if(typeof value!=='string'||!value||value!==value.trim()||new TextEncoder().encode(value).length>200||value.startsWith('system.')||value.includes('$')||/[\u0000-\u001f\u007f]/.test(value))throw new Error('INVALID_DATABASE: 初始集合名称无效')
  return value
}

/** Ordinary MongoDB collections only: never apply generic maintenance to
 * system, GridFS backing collections or dollar-qualified namespaces. */
export function validateManagedCollection(value:unknown):string{
 const name=validateInitialCollection(value)
 if(name.endsWith('.files')||name.endsWith('.chunks')||name.includes('\\'))throw new Error('INVALID_DATABASE: 不支持此集合的通用维护')
 return name
}

export interface DatabaseEncoding {charset?:string;collation?:string}
export interface DatabaseCreationOptions {
 charsets:{name:string;defaultCollation:string}[]
 collations:{name:string;charset:string}[]
 defaultCharset:string
 defaultCollation:string
 engines:string[]
}
export function encodingToken(value:unknown):string{
 if(typeof value!=='string'||! /^[A-Za-z0-9_]{1,128}$/.test(value))throw Error('INVALID_DATABASE: 字符集或排序规则无效')
 return value
}
export function normalizeDatabaseEncoding(value:unknown):DatabaseEncoding{
 if(value===undefined)return {}
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['charset','collation'].includes(k)))throw Error('INVALID_DATABASE: 字符集或排序规则无效')
 const input=value as DatabaseEncoding,charset=input.charset===undefined?undefined:encodingToken(input.charset),collation=input.collation===undefined?undefined:encodingToken(input.collation)
 if(collation&&!charset)throw Error('INVALID_DATABASE: 请先选择字符集')
 return {...(charset?{charset}:{}),...(collation?{collation}:{})}
}
export function databaseEncodingClause(value:unknown,metadata?:DatabaseCreationOptions):string{
 const {charset,collation}=normalizeDatabaseEncoding(value)
 if(metadata&&(charset&&!metadata.charsets.some(v=>v.name===charset)||collation&&!metadata.collations.some(v=>v.name===collation&&v.charset===charset)))throw Error('INVALID_DATABASE: 服务器不支持所选字符集或排序规则')
 return (charset?' DEFAULT CHARACTER SET '+charset:'')+(collation?' COLLATE '+collation:'')
}
export function canCreateObject(kind:DatabaseKind,node?:import('./types').ExplorerNode){
 if(!node?.database||protectedDatabase(kind,node.database)||kind==='redis'||kind==='clickhouse'&&['system','information_schema'].includes(node.database.toLowerCase()))return false
 if(kind==='mongodb')return node.kind==='database'||node.kind==='collection'||node.kind==='mongo-category'&&node.category==='collections'
 return node.kind==='database'||node.kind==='table'||node.kind==='view'||isMysqlFamily(kind)&&node.kind==='sql-category'&&node.sqlCategory==='tables'
}

export function canDesignObject(kind:DatabaseKind,node?:import('./types').ExplorerNode){
 return !!node?.entity&&canCreateObject(kind,node)&&!node.readOnly&&!node.maintenanceRestricted&&(kind==='mongodb'?node.kind==='collection':node.kind==='table')
}

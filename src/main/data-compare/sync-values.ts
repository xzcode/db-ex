import type {SchemaObject} from '../migration/mysql-schema'
import {mysqlUpsertKeys} from '../migration/mysql-schema'
import {sqliteShape,sqliteUpsertKeys} from '../migration/sqlite-shape'
import {sqlFileValue} from '../file-transfer/sql-values'
import type {CompareKind} from '../../shared/data-compare'
export type StoredCompareRecord={key:unknown;value:Record<string,unknown>;rawBson?:string}
export type SyncDifference={id:number;kind:CompareKind;source?:StoredCompareRecord;target?:StoredCompareRecord}
export const syncError=(message='比较结果已变化，请重新比较')=>Error('DATA_SYNC: '+message)
export const conflict=()=>Error('DATA_SYNC_CONFLICT: 源或目标记录已变化，请重新比较')
export function primaryKeys(object:SchemaObject|undefined,kind:string){
 if(kind==='sqlite')return sqliteUpsertKeys(sqliteShape(object))
 if(kind==='mysql'||kind==='mariadb')return object?.shape&&mysqlUpsertKeys({...object.shape,indexes:object.shape.indexes.filter(i=>i.name==='PRIMARY')})
}
export function sameRecord(a:StoredCompareRecord|undefined,b:StoredCompareRecord|undefined){
 if(!a||!b)return !a&&!b
 if(a.rawBson!==undefined||b.rawBson!==undefined)return a.rawBson===b.rawBson
 return JSON.stringify(a.key)===JSON.stringify(b.key)&&JSON.stringify(a.value)===JSON.stringify(b.value)
}
export function sqlRecord(columns:string[],keys:string[],value:Record<string,unknown>):StoredCompareRecord{
 const row=Object.fromEntries(columns.map(c=>[c,value[c]]))
 return {key:Object.fromEntries(keys.map(c=>[c,row[c]])),value:row}
}
export function sqlBindings(value:Record<string,unknown>,columns:string[],mysql=false){
 return columns.map(c=>{
  if(!Object.hasOwn(value,c))throw syncError('字段定义不兼容')
  const v=sqlFileValue(value[c])
  return mysql&&typeof v==='bigint'?v.toString():v
 })
}
export function sameRedisRecord(a:StoredCompareRecord|undefined,b:StoredCompareRecord|undefined){
 if(!a||!b)return !a&&!b
 const x=a.value,y=b.value
 return x.type===y.type&&x.dumpBase64===y.dumpBase64&&(x.expiresAt===y.expiresAt||typeof x.expiresAt==='number'&&typeof y.expiresAt==='number'&&Math.abs(x.expiresAt-y.expiresAt)<=1)
}

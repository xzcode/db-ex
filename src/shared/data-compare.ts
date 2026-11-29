import type {DatabaseKind} from './types'
import {migrationName} from './migration'
export type CompareKind='source-only'|'target-only'|'changed'
export type CompareFilter=CompareKind|'all'
export interface CompareLocation{connectionId:string;database:string;entity?:string}
export interface CompareRequest{source:CompareLocation;target:CompareLocation;keys?:string[];redisPattern?:string}
export interface CompareCounts{sourceOnly:number;targetOnly:number;changed:number;same:number}
export interface CompareJob{
 id:string;request:CompareRequest;kind:DatabaseKind;state:'running'|'completed'|'cancelled'|'failed'
 phase:'checking'|'source'|'target'|'matching'|'finished'
 startedAt:number;endedAt?:number;sourceRead:number;targetRead:number;bytesRead:number;counts:CompareCounts;keys:string[];error?:string
}
export interface CompareDifference{id:number;kind:CompareKind;key:string}
export interface CompareDetail extends CompareDifference{source?:string;target?:string;sourceTruncated:boolean;targetTruncated:boolean;changedFields:string[]}
export interface ComparePage{items:CompareDifference[];total:number;offset:number;limit:number}
export function compareSupported(kind:DatabaseKind){return ['mysql','mariadb','sqlite','mongodb','redis','clickhouse'].includes(kind)}
export function comparePairSupported(a:DatabaseKind,b:DatabaseKind){return compareSupported(a)&&compareSupported(b)&&(a===b||['mysql','mariadb'].includes(a)&&['mysql','mariadb'].includes(b))}
export function normalizeCompareRequest(input:unknown):CompareRequest{
 const invalid=()=>Error('DATA_COMPARE: 比较参数无效')
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const v=input as Record<string,unknown>
 const location=(value:unknown):CompareLocation=>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid()
  const a=value as Record<string,unknown>,connectionId=migrationName(a.connectionId),database=migrationName(a.database)
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(connectionId))throw invalid()
  return {connectionId,database,...(a.entity!==undefined?{entity:migrationName(a.entity)}:{})}
 }
 const source=location(v.source),target=location(v.target)
 let keys:string[]|undefined
 if(v.keys!==undefined){
  if(!Array.isArray(v.keys)||!v.keys.length||v.keys.length>1000)throw invalid()
  keys=v.keys.map(migrationName);if(new Set(keys).size!==keys.length)throw invalid()
 }
 let redisPattern:string|undefined
 if(v.redisPattern!==undefined){
  if(typeof v.redisPattern!=='string'||!v.redisPattern.length||v.redisPattern.length>1024||v.redisPattern.includes('\0')||source.entity||target.entity||keys)throw invalid()
  redisPattern=v.redisPattern
 }else if(!source.entity||!target.entity)throw invalid()
 if(source.connectionId===target.connectionId&&source.database===target.database&&source.entity===target.entity)throw Error('DATA_COMPARE: 源与目标不能是同一对象')
 return {source,target,...(keys?{keys}:{}),...(redisPattern!==undefined?{redisPattern}:{})}
}
export function newCompareCounts():CompareCounts{return {sourceOnly:0,targetOnly:0,changed:0,same:0}}

import type {DatabaseKind} from './types'
import {migrationName} from './migration'
export type CompareKind='source-only'|'target-only'|'changed'
export type CompareFilter=CompareKind|'all'
export interface CompareLocation{connectionId:string;database:string;entity?:string}
export interface CompareRequest{source:CompareLocation;target:CompareLocation;keys?:string[];redisPattern?:string}
export interface CompareCounts{sourceOnly:number;targetOnly:number;changed:number;same:number}
export interface CompareJob{
 id:string;request:CompareRequest;kind:DatabaseKind;state:'queued'|'running'|'completed'|'cancelled'|'failed'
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

export interface CompareSelection{comparisonId:string;kinds:CompareKind[];ids?:number[]}
export interface SyncPlanRequest{selections:CompareSelection[]}
export interface SyncPlanEntry{comparisonId:string;request:CompareRequest;kind:DatabaseKind;counts:CompareCounts;writable:boolean;reason?:string}
export interface SyncPlan{id:string;createdAt:number;expiresAt:number;entries:SyncPlanEntry[];counts:CompareCounts;writable:boolean}
export type SyncState='running'|'completed'|'failed'|'cancelled'|'partial'|'uncertain'
export interface SyncObjectResult{comparisonId:string;request:CompareRequest;state:SyncState|'queued';committed:number;pending:number;conflictId?:number;error?:string}
export interface SyncJob{id:string;planId:string;state:SyncState;startedAt:number;endedAt?:number;total:number;committed:number;pending:number;objects:SyncObjectResult[];error?:string}
export interface ComparePreset{id:string;name:string;requests:CompareRequest[];updatedAt:string}
export const compareKinds:CompareKind[]=['source-only','changed','target-only']
export function normalizeCompareBatch(input:unknown):CompareRequest[]{
 if(!Array.isArray(input)||!input.length||input.length>500)throw Error('DATA_COMPARE: 比较参数无效')
 const values=input.map(normalizeCompareRequest)
 if(new Set(values.map(v=>JSON.stringify(v))).size!==values.length)throw Error('DATA_COMPARE: 比较对象重复')
 return values
}
export function normalizeSyncRequest(input:unknown):SyncPlanRequest{
 const invalid=()=>Error('DATA_SYNC: 差异选择无效')
 if(!input||typeof input!=='object'||!Array.isArray((input as SyncPlanRequest).selections))throw invalid()
 const selections=(input as SyncPlanRequest).selections
 if(!selections.length||selections.length>500)throw invalid()
 const result=selections.map(v=>{
  if(!v||typeof v.comparisonId!=='string'||!/^[a-f0-9-]{36}$/i.test(v.comparisonId)||!Array.isArray(v.kinds)||!v.kinds.length||v.kinds.some(k=>!compareKinds.includes(k))||new Set(v.kinds).size!==v.kinds.length)throw invalid()
  let ids:number[]|undefined
  if(v.ids!==undefined){
   if(!Array.isArray(v.ids)||!v.ids.length||v.ids.length>20000||v.ids.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(v.ids).size!==v.ids.length)throw invalid()
   ids=[...v.ids].sort((a,b)=>a-b)
  }
  return {comparisonId:v.comparisonId,kinds:[...v.kinds],...(ids?{ids}:{})}
 })
 if(new Set(result.map(v=>v.comparisonId)).size!==result.length)throw invalid()
 return {selections:result}
}

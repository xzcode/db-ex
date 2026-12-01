import type {RedisValueType} from './types'
export interface RedisDesignRow{field:string;value:string;score:string}
export interface RedisCreateDraft{key:string;type:RedisValueType;ttl:number;value:string;rows:RedisDesignRow[]}
export const redisTypes:RedisValueType[]=['string','hash','list','set','zset','stream']
const fail=()=>Error('OBJECT_DESIGN: Key 定义无效')
const text=(v:unknown,max:number,empty=true)=>{if(typeof v!=='string'||v.length>max||v.includes('\0')||!empty&&!v.length)throw fail();return v}
export function redisKeyDefinition(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw fail()
 const v=input as RedisCreateDraft,key=text(v.key,4096,false)
 if(!redisTypes.includes(v.type)||!Number.isSafeInteger(v.ttl)||v.ttl!==-1&&(v.ttl<1||v.ttl>2147483647))throw fail()
 let command:string,args:string[]
 if(v.type==='string'){command='SET';args=[text(v.value,65536)]}
 else{
  if(!Array.isArray(v.rows)||!v.rows.length||v.rows.length>100)throw fail()
  const rows=v.rows.map(r=>{
   if(!r||typeof r!=='object')throw fail()
   return {field:text(r.field,65536),value:text(r.value,65536),score:text(r.score,80)}
  })
  if(v.type==='hash'||v.type==='stream'){
   if(new Set(rows.map(r=>r.field)).size!==rows.length)throw fail()
   command=v.type==='hash'?'HSET':'XADD';args=[...(v.type==='stream'?['*']:[]),...rows.flatMap(r=>[r.field,r.value])]
  }else if(v.type==='zset'){
   if(new Set(rows.map(r=>r.value)).size!==rows.length||rows.some(r=>!r.score||!Number.isFinite(Number(r.score))))throw fail()
   command='ZADD';args=rows.flatMap(r=>[r.score,r.value])
  }else{command=v.type==='list'?'RPUSH':'SADD';args=rows.map(r=>r.value)}
 }
 if(new TextEncoder().encode(JSON.stringify(args)).length>1024*1024)throw fail()
 return {key,type:v.type,ttl:v.ttl,command,args}
}
export function redisRenameDefinition(key:unknown,next:unknown,type:unknown,ttl?:unknown){
 const source=text(key,4096,false),target=text(next,4096,false)
 if(!redisTypes.includes(type as RedisValueType)||ttl!==undefined&&(!Number.isSafeInteger(ttl)||ttl!==-1&&((ttl as number)<1||(ttl as number)>2147483647)))throw fail()
 if(source===target&&ttl===undefined)throw fail()
 return {source,target,type:type as RedisValueType,ttl:ttl as number|undefined}
}

export interface RedisMemberEdit{key:string;type:Exclude<RedisValueType,'string'>;mode:'add'|'update'|'delete';row:RedisDesignRow;original?:Record<string,string>}
export function redisMemberDefinition(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw fail()
 const v=input as RedisMemberEdit,key=text(v.key,4096,false)
 if(!['hash','list','set','zset','stream'].includes(v.type)||!['add','update','delete'].includes(v.mode)||!v.row||typeof v.row!=='object')throw fail()
 const row={field:text(v.row.field,65536),value:text(v.row.value,65536),score:text(v.row.score,80)}
 // Invalid UTF-8 in the legacy collection preview can be represented by U+FFFD.
 // Never target an ambiguous preview as an existing member.
 const orig=(name:string,max=65536)=>{
  const value=text(v.original?.[name],max)
  if(value.includes('\ufffd'))throw fail()
  return value
 }
 let args:string[]
 if(v.mode==='add'){
  if(v.type==='zset'&&(!row.score||!Number.isFinite(Number(row.score))))throw fail()
  args=v.type==='hash'||v.type==='stream'?[row.field,row.value]:v.type==='zset'?[row.score,row.value]:[row.value]
 }else if(v.type==='hash'){args=[orig('field'),orig('value'),...(v.mode==='update'?[row.value]:[])]}
 else if(v.type==='list'){
  if(v.mode!=='update')throw fail()
  const index=orig('index',30);if(!/^\d{1,10}$/.test(index))throw fail()
  args=[index,orig('value'),row.value]
 }else if(v.type==='set'){if(v.mode!=='delete')throw fail();args=[orig('member')]}
 else if(v.type==='zset'){
  if(v.mode==='update'&&(!row.score||!Number.isFinite(Number(row.score))))throw fail()
  args=[orig('member'),orig('score',80),...(v.mode==='update'?[row.score]:[])]
 }else{
  if(v.mode!=='delete')throw fail()
  const id=orig('id',64);if(!/^\d+-\d+$/.test(id))throw fail();args=[id]
 }
 if(new TextEncoder().encode(JSON.stringify(args)).length>1024*1024)throw fail()
 return {key,type:v.type,mode:v.mode,args}
}

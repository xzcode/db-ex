import test from 'node:test'
import assert from 'node:assert/strict'
import type Redis from 'ioredis'
import {RedisOperations} from '../src/main/operations/redis'
import type {RedisOperation} from '../src/shared/types'

const read={writable:false,confirmed:false},budget=2*1024*1024
type Kind='list'|'stream'|'hash'|'set'|'zset'
function fixture(kind:Kind,count=100,size=65536){
 const values=Array.from({length:count},(_,i)=>String(i).padStart(4,'0')+':'+ 'a'.repeat(size-5))
 const entries=values.map((value,i)=>[`${i+1}-0`,['value',value]] as [string,string[]])
 const scan=kind==='hash'?values.flatMap((value,i)=>[String(i),value]):kind==='zset'?values.flatMap((value,i)=>[value,String(i)]):values
 const range=(start:string,limit:number)=>entries.filter(([id])=>start==='-'||Number(id.split('-')[0])>Number(start.slice(1).split('-')[0])).slice(0,limit)
 const client={type:async()=>kind,ttl:async()=>-1,llen:async()=>count,hlen:async()=>count,scard:async()=>count,zcard:async()=>count,xlen:async()=>count,
  lrange:async(_key:string,start:number,end:number)=>values.slice(start,end+1),
  lrangeBuffer:async(_key:string,start:number,end:number)=>values.slice(start,end+1).map(v=>Buffer.from(v)),
  xrange:async(_key:string,start:string,_end:string,_count:string,limit:number)=>range(start,limit),
  xrangeBuffer:async(_key:string,start:string,_end:string,_count:string,limit:number)=>range(start,limit).map(([id,v])=>[Buffer.from(id),v.map(s=>Buffer.from(s))]),
  call:async()=>['0',scan],callBuffer:async()=>[Buffer.from('0'),scan.map(s=>Buffer.from(s))],disconnect(){}
 } as unknown as Redis
 return new RedisOperations(client)
}
function identity(kind:Kind,row:Record<string,string>,binary:boolean){
 if(kind==='list')return Number(row.index)
 if(kind==='stream')return Number(row.id.split('-')[0])-1
 const raw=kind==='hash'?row.field:row.member,value=binary?Buffer.from(raw,'base64').toString():raw
 return Number(kind==='hash'?value:value.slice(0,4))
}
async function traverse(operations:RedisOperations,kind:Kind,binary:boolean,count:number){
 let cursor:string|undefined,offset:number|undefined,pages=0
 const positions=new Set<string>(),seen:number[]=[]
 do{
  const position=JSON.stringify([cursor,offset]);assert(!positions.has(position),'pagination must advance');positions.add(position)
  const op={action:binary?'redis.getBinary':'redis.get',key:'fixture',cursor,offset} as RedisOperation
  const page=await operations.execute(op,read),rows=binary?page.redisBinary!.rows:page.rows
  assert(rows.length<=500);assert(rows.reduce((n,r)=>n+Buffer.byteLength(JSON.stringify(r)),0)<=budget)
  if(binary){assert.equal(rows.length,page.rows.length);assert(page.redisBinary!.rowTruncated.every(i=>i>=0&&i<rows.length))}
  seen.push(...rows.map(row=>identity(kind,row,binary)))
  cursor=page.nextCursor;offset=page.nextOffset;pages++
  assert(pages<100,'pagination must terminate')
 }while(cursor!==undefined||offset!==undefined)
 assert.deepEqual(seen.sort((a,b)=>a-b),Array.from({length:count},(_,i)=>i))
 assert(pages>1,'fixture must exercise bounded page continuation')
}

for(const binary of [false,true])for(const kind of ['list','stream','hash','set','zset'] as const){
 test(`Redis ${binary?'binary':'text'} ${kind} pagination retains every large row after byte-budget trimming`,async()=>{
  await traverse(fixture(kind),kind,binary,100)
 })
}
for(const binary of [false,true])test(`Redis ${binary?'binary':'text'} SCAN retains compact batches beyond the 500-row limit`,async()=>{
 await traverse(fixture('set',512,10),'set',binary,512)
})

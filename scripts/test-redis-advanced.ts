import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {newConnectionConfig} from '../src/shared/connection-form'
import {createRedisClient,setRedisReadBudget} from '../src/main/connections/redis-client'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {RedisOperations} from '../src/main/operations/redis'
import type {ConnectionConfig,RedisOperation} from '../src/shared/types'
import type {RedisMemberEdit} from '../src/shared/redis-design'
const port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR,local=process.env.DBEX_DESIGN_LOCAL_FIXTURE==='1'
if(process.env.DBEX_M11_ENGINE!=='redis'||!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD))throw Error('Explicit disposable loopback Redis fixture required')
const config:ConnectionConfig={...newConnectionConfig('redis'),name:'Redis bytes fixture',host:'127.0.0.1',port,username:'default',password:process.env.DBEX_M11_PASSWORD||'',...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const transport=await createTransport({ssh:config.ssh}),client=await createRedisClient(config,transport,await loadConnectionTls(config))
const operations=new RedisOperations(client),prefix='dbex_advanced_'+randomBytes(6).toString('hex')+':',keys:string[]=[]
const named=(suffix:string)=>{const key=prefix+suffix;keys.push(key);return key}
const write={writable:true,confirmed:true},read={writable:false,confirmed:false}
const exec=(op:RedisOperation)=>operations.execute(op,write)
const edit=(input:RedisMemberEdit)=>exec({action:'redis.editMember',edit:input,confirmed:true})
const row=(field='',value='',score='0')=>({field,value,score})
const original=(key:string)=>exec({action:'redis.getBinary',key})
async function verifyPagination(key:string,type:'list'|'stream'|'hash'|'set'|'zset',count:number,compact=false){
 for(const binary of [false,true]){
  const seen:number[]=[],positions=new Set<string>();let cursor:string|undefined,offset:number|undefined,pages=0
  do{
   const position=JSON.stringify([cursor,offset]);assert(!positions.has(position),'pagination must advance');positions.add(position)
   // Match the production adapter: one unchanged 8 MiB wire budget per operation.
   const budget=setRedisReadBudget(client,8*1024*1024)!
   let page
   try{page=await operations.execute({action:binary?'redis.getBinary':'redis.get',key,cursor,offset},read);assert(!budget.exceeded&&budget.receivedBytes<=budget.limitBytes)}finally{setRedisReadBudget(client,undefined)}
   const rows=binary?page.redisBinary!.rows:page.rows
   assert(rows.length<=500);assert(rows.reduce((n,r)=>n+Buffer.byteLength(JSON.stringify(r)),0)<=2*1024*1024)
   if(binary){assert.equal(rows.length,page.rows.length);assert(page.redisBinary!.rowTruncated.every(i=>i>=0&&i<rows.length))}
   for(const [index,item] of rows.entries()){
    let id:number
    if(type==='list')id=Number(item.index)
    else if(type==='stream')id=Number(item.id.split('-')[0])-1
    else{const raw=type==='hash'?item.field:item.member,value=binary?Buffer.from(raw,'base64').toString():raw;id=Number(type==='hash'||compact?value:value.slice(0,4))}
    seen.push(id)
    if(binary&&!compact&&(type==='stream'||id===count-1))assert(page.redisBinary!.rowTruncated.includes(index),'incomplete members stay protected after pagination')
   }
   cursor=page.nextCursor;offset=page.nextOffset;pages++;assert(pages<100,'pagination must terminate')
  }while(cursor!==undefined||offset!==undefined)
  assert.deepEqual(seen.sort((a,b)=>a-b),Array.from({length:count},(_,i)=>i),type+' '+(binary?'binary':'text')+' must return every member exactly once')
  assert(pages>1,'fixture must exercise bounded continuation')
 }
}
try{
 const string=named('string')
 await assert.rejects(operations.execute({action:'redis.createKey',definition:{key:string,type:'string',value:'00ff8000',rows:[],encoding:'hex',ttl:120},confirmed:true},read),/WRITE_CONFIRMATION/)
 await exec({action:'redis.createKey',definition:{key:string,type:'string',value:'00ff8000',rows:[],encoding:'hex',ttl:120},confirmed:true})
 const initial=await original(string)
 assert.equal(initial.redisBinary?.value,'AP+AAA==');assert.equal(initial.length,4)
 const expected={offset:0,length:4,value:{encoding:'base64' as const,value:initial.redisBinary!.value!}}
 await exec({action:'redis.setBinary',key:string,value:{encoding:'hex',value:'ff0001'},expected,confirmed:true})
 assert.deepEqual(await client.getBuffer(string),Buffer.from([255,0,1]));assert((await client.ttl(string))>0)
 await assert.rejects(exec({action:'redis.setBinary',key:string,value:{encoding:'hex',value:'00'},expected,confirmed:true}),/CONFLICT/)
 const large=named('large'),bytes=Buffer.alloc(2*65536+13)
 for(let i=0;i<bytes.length;i++)bytes[i]=i%256
 await client.set(large,bytes,'EX',120)
 const page=await exec({action:'redis.getBinary',key:large,offset:65536})
 assert.equal(page.nextOffset,131072);assert.equal(page.redisBinary?.offset,65536)
 const replacement=Buffer.alloc(65536,255)
 const range={offset:65536,length:bytes.length,value:{encoding:'base64' as const,value:page.redisBinary!.value!}}
 await exec({action:'redis.setBinary',key:large,value:{encoding:'base64',value:replacement.toString('base64')},expected:range,confirmed:true})
 const after=await client.getBuffer(large)
 assert(after);assert.deepEqual(after.subarray(0,65536),bytes.subarray(0,65536));assert.deepEqual(after.subarray(65536,131072),replacement);assert.deepEqual(after.subarray(131072),bytes.subarray(131072));assert((await client.ttl(large))>0)
 await assert.rejects(exec({action:'redis.setBinary',key:large,value:{encoding:'base64',value:replacement.toString('base64')},expected:range,confirmed:true}),/CONFLICT/)
 await assert.rejects(exec({action:'redis.setBinary',key:large,value:{encoding:'hex',value:'00'},expected:range,confirmed:true}),/分页/)
 await client.del(string)
 await assert.rejects(exec({action:'redis.setBinary',key:string,value:{encoding:'utf8',value:'resurrect'},expected,confirmed:true}),/CONFLICT/)
 assert.equal(await client.exists(string),0)

 const hash=named('hash')
 await exec({action:'redis.createKey',definition:{key:hash,type:'hash',value:'',rows:[row('00ff','8000'),row('01','02')],encoding:'hex',ttl:120},confirmed:true})
 const hashOriginal=(await original(hash)).redisBinary!.rows.find(r=>r.field==='AP8=')!
 assert.equal(hashOriginal.value,'gAA=')
 await edit({key:hash,type:'hash',mode:'update',encoding:'hex',originalEncoding:'base64',rename:true,row:row('ff00','0001'),original:hashOriginal})
 assert.deepEqual(await client.hgetBuffer(hash,Buffer.from([255,0])),Buffer.from([0,1]));assert.equal(await client.hexists(hash,Buffer.from([0,255])),0)
 await assert.rejects(edit({key:hash,type:'hash',mode:'update',encoding:'hex',originalEncoding:'base64',rename:true,row:row('01','00'),original:{field:'/wA=',value:'AAE='}}),/CONFLICT/)
 await client.hset(hash,'oversized',Buffer.alloc(70000,0xff))
 const oversized=await original(hash)
 assert(oversized.redisBinary!.rowTruncated.some(i=>oversized.redisBinary!.rows[i].field===Buffer.from('oversized').toString('base64')))
 assert((await client.ttl(hash))>0)

 const list=named('list')
 await exec({action:'redis.createKey',definition:{key:list,type:'list',value:'',rows:[row('','ff'),row('','ff'),row('','00')],encoding:'hex',ttl:120},confirmed:true})
 const listRead=await original(list)
 await edit({key:list,type:'list',mode:'delete',row:row(),encoding:'hex',originalEncoding:'base64',original:listRead.redisBinary!.rows[1],expectedLength:3})
 assert.deepEqual(await client.lrangeBuffer(list,0,-1),[Buffer.from([255]),Buffer.from([0])])
 const current=(await original(list)).redisBinary!.rows[0]
 await edit({key:list,type:'list',mode:'add',row:row('','80'),encoding:'hex',originalEncoding:'base64',original:current,expectedLength:2,position:'before'})
 assert.deepEqual(await client.lrangeBuffer(list,0,-1),[Buffer.from([128]),Buffer.from([255]),Buffer.from([0])])
 await assert.rejects(edit({key:list,type:'list',mode:'delete',row:row(),encoding:'hex',originalEncoding:'base64',original:current,expectedLength:2}),/CONFLICT/)
 const middle=(await original(list)).redisBinary!.rows[1]
 await edit({key:list,type:'list',mode:'add',row:row('','01'),encoding:'hex',originalEncoding:'base64',original:middle,expectedLength:3,position:'after'})
 assert.deepEqual(await client.lrangeBuffer(list,0,-1),[Buffer.from([128]),Buffer.from([255]),Buffer.from([1]),Buffer.from([0])]);assert((await client.ttl(list))>0)

 const set=named('set')
 await exec({action:'redis.createKey',definition:{key:set,type:'set',value:'',rows:[row('','ff'),row('','00')],encoding:'hex',ttl:-1},confirmed:true})
 await edit({key:set,type:'set',mode:'update',row:row('','80'),encoding:'hex',originalEncoding:'base64',original:{member:'/w=='}})
 assert.equal(await client.sismember(set,Buffer.from([255])),0);assert.equal(await client.sismember(set,Buffer.from([128])),1)
 await assert.rejects(edit({key:set,type:'set',mode:'update',row:row('','00'),encoding:'hex',originalEncoding:'base64',original:{member:'gA=='}}),/CONFLICT/)

 const zset=named('zset')
 await exec({action:'redis.createKey',definition:{key:zset,type:'zset',value:'',rows:[row('','ff','1')],encoding:'hex',ttl:-1},confirmed:true})
 await edit({key:zset,type:'zset',mode:'update',row:row('','8000','2.5'),encoding:'hex',originalEncoding:'base64',rename:true,original:{member:'/w==',score:'1'}})
 assert.equal(await client.zscore(zset,Buffer.from([128,0])),'2.5');assert.equal(await client.zscore(zset,Buffer.from([255])),null)

 const stream=named('stream')
 await exec({action:'redis.createKey',definition:{key:stream,type:'stream',value:'',rows:[row('ff','8000'),row('00','01')],encoding:'hex',ttl:120},confirmed:true})
 const streamFirst=(await original(stream)).redisBinary!.rows[0]
 assert.deepEqual(JSON.parse(streamFirst.fields),['/w==','gAA=','AA==','AQ=='])
 await edit({key:stream,type:'stream',mode:'add',row:row(),rows:[row('01','00'),row('02','ff')],encoding:'hex',originalEncoding:'base64'})
 assert.equal(await client.xlen(stream),2)
 await edit({key:stream,type:'stream',mode:'delete',row:row(),encoding:'hex',originalEncoding:'base64',original:streamFirst})
 assert.equal(await client.xlen(stream),1);assert((await client.ttl(stream))>0)
 const stale=(await original(stream)).redisBinary!.rows[0]
 await client.del(stream);await client.xadd(stream,stale.id,'different','payload')
 await assert.rejects(edit({key:stream,type:'stream',mode:'delete',row:row(),encoding:'hex',originalEncoding:'base64',original:stale}),/CONFLICT/)
 // ACL denial must be detected before transient list markers or renamed
 // members are written. Users are scoped to this disposable fixture prefix.
 const user=prefix+'acl',password=randomBytes(24).toString('hex')
 let restricted:Awaited<ReturnType<typeof createRedisClient>>|undefined
 try{
  await client.call('ACL','SETUSER',user,'on','>'+password,'~'+prefix+'*','+@all','-lrem','-hdel','-zrem','-srem')
  restricted=await createRedisClient({...config,username:user,password},transport,await loadConnectionTls(config))
  const limited=new RedisOperations(restricted),before=await client.lrangeBuffer(list,0,-1),listPage=await original(list)
  await assert.rejects(limited.execute({action:'redis.editMember',edit:{key:list,type:'list',mode:'delete',row:row(),encoding:'hex',originalEncoding:'base64',original:listPage.redisBinary!.rows[1],expectedLength:before.length},confirmed:true},write),/NOPERM/)
  assert.deepEqual(await client.lrangeBuffer(list,0,-1),before)
  await assert.rejects(limited.execute({action:'redis.editMember',edit:{key:hash,type:'hash',mode:'update',encoding:'hex',originalEncoding:'base64',rename:true,row:row('ab','cd'),original:{field:'/wA=',value:'AAE='}},confirmed:true},write),/NOPERM/)
  assert.equal(await client.hexists(hash,Buffer.from([171])),0);assert.deepEqual(await client.hgetBuffer(hash,Buffer.from([255,0])),Buffer.from([0,1]))
 }finally{restricted?.disconnect();await client.call('ACL','DELUSER',user)}
 // Cross both native batches and the byte cap in every affected collection type.
 const count=130,payloads=Array.from({length:count},(_,i)=>Buffer.from(String(i).padStart(4,'0')+':'+ 'a'.repeat(65536-5+(i===count-1?1:0))))
 for(const type of ['list','stream','hash','set','zset'] as const){
  const key=named('pagination-'+type)
  if(type==='list')await client.rpush(key,...payloads)
  else if(type==='hash')await client.hset(key,...payloads.flatMap((value,i)=>[String(i),value]))
  else if(type==='set')await client.sadd(key,...payloads)
  else if(type==='zset')await client.zadd(key,...payloads.flatMap((value,i)=>[String(i),value]))
  else for(const [i,value]of payloads.entries())await client.xadd(key,`${i+1}-0`,'value',value)
  await verifyPagination(key,type,count)
  assert.equal(type==='list'?await client.llen(key):type==='stream'?await client.xlen(key):type==='hash'?await client.hlen(key):type==='set'?await client.scard(key):await client.zcard(key),count)
  await client.unlink(key)
 }
 // Redis compact encodings can return more than COUNT, including >500 rows.
 const compact=named('pagination-compact');await client.sadd(compact,...Array.from({length:512},(_,i)=>String(i)))
 await verifyPagination(compact,'set',512,true)
 console.log('Redis pagination: text/binary List, Stream, Hash, Set and ZSet traverse all large members; compact SCAN resumes after 500 rows; 2 MiB pages, 8 MiB wire budgets and incomplete-member protection retained')
 console.log('Redis advanced: exact binary create/read/write for six types; byte-range CAS/TTL; duplicate-safe indexed list edits; hash/set/zset rename no-clobber; multi-field streams and stale entry protection; ACL denial without partial member changes passed')
}finally{
 try{if(client.status==='ready')for(const key of keys)await client.unlink(key)}finally{client.disconnect();await transport.close()}
}

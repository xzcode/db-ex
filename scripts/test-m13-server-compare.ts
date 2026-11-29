import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {BSON} from 'mongodb'
import {DataCompareService} from '../src/main/data-compare/service'
import {newConnectionConfig} from '../src/shared/connection-form'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openMysqlClient} from '../src/main/connections/mysql-client'
import {openMongoClient} from '../src/main/connections/mongo-client'
import {openClickHouseClients} from '../src/main/connections/clickhouse-client'
import {createRedisClient} from '../src/main/connections/redis-client'
import type {ConnectionConfig,DatabaseKind} from '../src/shared/types'
import type {CompareRequest} from '../src/shared/data-compare'
const kind=process.env.DBEX_M11_ENGINE as DatabaseKind,port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR
const local=process.env.DBEX_M13_LOCAL_FIXTURE==='1'
if(!['mysql','mariadb','mongodb','redis','clickhouse'].includes(kind)||!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD))throw Error('Explicit disposable loopback fixture required')
const config:ConnectionConfig={...newConnectionConfig(kind),name:'M13 compare fixture',host:'127.0.0.1',port,username:process.env.DBEX_M11_USERNAME||(kind==='redis'?'default':kind==='mongodb'||kind==='clickhouse'?(local?'':'dbex'):'root'),password:process.env.DBEX_M11_PASSWORD||'',...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const db='dbex_m13_'+randomBytes(6).toString('hex'),route=await createTransport({ssh:config.ssh}),tls=await loadConnectionTls(config),proxy=await route.socks()
const configs:Record<string,ConnectionConfig>={source:{...config,name:'M13 source',proxy:{enabled:true,type:'socks5',...proxy}},target:{...config,name:'M13 target'}}
const owner=103,service=new DataCompareService(id=>configs[id]!)
let cleanup:()=>Promise<void>=async()=>{},req:CompareRequest
async function finish(id:string){
 for(let i=0;i<1200;i++){const job=service.status(owner,id);if(job.state!=='running')return job;await new Promise(r=>setTimeout(r,25))}
 throw Error('Comparison timed out')
}
try{
 if(kind==='redis'){
  configs.source.redisDb=0;configs.target.redisDb=1
  const a=await createRedisClient(configs.source,route,tls),b=await createRedisClient(configs.target,route,tls),names=['same','changed','left','right'].map(n=>db+':'+n)
  cleanup=async()=>{await a.del(...names).catch(()=>{});await b.del(...names).catch(()=>{});a.disconnect();b.disconnect()}
  await a.set(names[0]!,Buffer.from([0,255,128]));await b.set(names[0]!,Buffer.from([0,255,128]),'PX',600000)
  await a.hset(names[1]!,'f','source');await b.hset(names[1]!,'f','target')
  await a.set(names[2]!,'left');await b.set(names[3]!,'right')
  req={source:{connectionId:'source',database:'0'},target:{connectionId:'target',database:'1'},redisPattern:db+':*'}
 }else{
  req={source:{connectionId:'source',database:db,entity:'a'},target:{connectionId:'target',database:db,entity:'b'}}
  if(kind==='mongodb'){
   const client=await openMongoClient(config,route,tls),database=client.db(db)
   cleanup=async()=>{await database.dropDatabase().catch(()=>{});await client.close()}
   const a=await database.createCollection('a'),b=await database.createCollection('b'),id=(n:number)=>new BSON.ObjectId(n.toString(16).padStart(24,'0'))
   const same={_id:id(1),amount:BSON.Decimal128.fromString('12345678901234567890.12345678'),payload:new BSON.Binary(Buffer.from([0,255,128])),text:null}
   await a.insertMany([same,{_id:id(2),v:new BSON.Int32(7)},{_id:id(3),v:'left'}])
   await b.insertMany([same,{_id:id(2),v:BSON.Long.fromString('7')},{_id:id(4),v:'right'}])
  }else if(kind==='clickhouse'){
   const pool=await openClickHouseClients(config,route,tls),client=pool.make('default',30000)
   cleanup=async()=>{await client.command({query:'DROP DATABASE IF EXISTS '+db+' SYNC'}).catch(()=>{});await pool.close()}
   await client.command({query:'CREATE DATABASE '+db})
   const ddl=' (id UInt64,amount Decimal(38,8),payload String,note Nullable(String)) ENGINE=MergeTree ORDER BY id'
   for(const name of ['a','b'])await client.command({query:'CREATE TABLE '+db+'.'+name+ddl})
   const same="(18446744073709551615,12345678901234567890.12345678,unhex('00ff80'),NULL)"
   await client.command({query:'INSERT INTO '+db+'.a VALUES '+same+",(2,1.12345678,'s','source'),(3,0,'a','left')"})
   await client.command({query:'INSERT INTO '+db+'.b VALUES '+same+",(2,1.12345679,'s','source'),(4,0,'b','right')"})
   req.keys=['id']
  }else{
   const client=await openMysqlClient(config,route,tls),q=(name:string)=>String.fromCharCode(96)+name+String.fromCharCode(96),table=(name:string)=>q(db)+'.'+q(name)
   cleanup=async()=>{await client.query('DROP DATABASE IF EXISTS '+q(db)).catch(()=>{});client.destroy()}
   await client.query('CREATE DATABASE '+q(db)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci')
   const ddl=' (id BIGINT UNSIGNED PRIMARY KEY,amount DECIMAL(30,8),payload VARBINARY(32),note VARCHAR(100)) ENGINE=InnoDB'
   for(const name of ['a','b'])await client.query('CREATE TABLE '+table(name)+ddl)
   const same=['18446744073709551615','12345678901234567890.12345678',Buffer.from([0,255,128]),null]
   await client.execute('INSERT INTO '+table('a')+' VALUES (?,?,?,?),(?,?,?,?),(?,?,?,?)',[...same,'2','1.12345678',Buffer.from([0,255]),'中文','3','0',Buffer.from([1]),'left'])
   await client.execute('INSERT INTO '+table('b')+' VALUES (?,?,?,?),(?,?,?,?),(?,?,?,?)',[...same,'2','1.12345679',Buffer.from([0,255]),'中文','4','0',Buffer.from([2]),'right'])
  }
 }
 const job=service.start(owner,req),done=await finish(job.id)
 assert.equal(done.state,'completed',JSON.stringify(done));assert.deepEqual(done.counts,{same:1,changed:1,sourceOnly:1,targetOnly:1});assert.equal(done.sourceRead,3);assert.equal(done.targetRead,3)
 const detail=service.detail(owner,job.id,service.page(owner,job.id,'changed',0,50).items[0]!.id)
 if(kind==='mongodb'){assert.deepEqual(detail.changedFields,['v']);assert.match(detail.source!,/\$numberInt/);assert.match(detail.target!,/\$numberLong/)}
 else if(kind==='redis'){assert(detail.changedFields.includes('dumpBase64'))}
 else{assert.deepEqual(detail.changedFields,['amount']);assert.match(detail.source!,/1\.12345678/);assert.match(detail.target!,/1\.12345679/)}
 const second=await finish(service.start(owner,req).id);assert.equal(second.state,'completed',JSON.stringify(second));assert.deepEqual(second.counts,done.counts)
 console.log('M13 '+kind+' actual read-only comparison, exact value changes, source/target-only and repeatability passed')
}finally{await service.closeAll();await cleanup();await route.close()}

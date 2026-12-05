import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {MongoClient,BSON} from 'mongodb'
import {createConnection} from 'mysql2/promise'
import {MigrationService} from '../src/main/migration/service'
import {newConnectionConfig} from '../src/shared/connection-form'
import type {ConnectionConfig} from '../src/shared/types'
import type {MigrationRequest} from '../src/shared/migration'

const mysqlPort=Number(process.env.DBEX_SQL_MONGO_MYSQL_PORT),mongoPort=Number(process.env.DBEX_SQL_MONGO_MONGO_PORT)
if(process.env.DBEX_SQL_MONGO_ISOLATED!=='1'||![mysqlPort,mongoPort].every(p=>Number.isInteger(p)&&p>=1024&&p<=65535))throw Error('Explicit isolated loopback fixture required')
const suffix=randomBytes(5).toString('hex'),db='dbex_sql_'+suffix,docDb='dbex_mongo_'+suffix,dst='dbex_mongo_dst_'+suffix
const password=process.env.DBEX_SQL_MONGO_MYSQL_PASSWORD||'dbex-fixture-only'
const mysql=await createConnection({host:'127.0.0.1',port:mysqlPort,user:'root',password})
const replica=process.env.DBEX_SQL_MONGO_REPLICA==='1'
const uri='mongodb://127.0.0.1:'+mongoPort+'/?'+(replica?'replicaSet=dbex-v125-rs':'directConnection=true')
const mongo=await new MongoClient(uri).connect()
const configs:Record<string,ConnectionConfig>={
 sql:{...newConnectionConfig('mysql'),name:'SQL fixture',host:'127.0.0.1',port:mysqlPort,username:'root',password},
 mongo:{...newConnectionConfig('mongodb'),name:'Mongo URI fixture',host:'127.0.0.1',port:mongoPort,uri},
 alias:{...newConnectionConfig('mongodb'),name:'Mongo host fixture',host:'127.0.0.1',port:mongoPort,mongoTopology:replica?'discover':'direct',...(replica?{mongoReplicaSet:'dbex-v125-rs'}:{})}
}
const service=new MigrationService(id=>configs[id]!),owner=125
async function run(request:MigrationRequest){
 const plan=await service.preview(owner,request)
 assert(plan.steps.length&&plan.steps.every(s=>s.executable),JSON.stringify(plan.steps))
 const job=service.start(owner,plan.id,plan.steps.map(s=>s.id))
 for(let i=0;i<1200;i++){
  const result=service.list(owner).find(j=>j.id===job.id)!
  if(result.state!=='running'){assert.equal(result.state,'completed',JSON.stringify(result));await new Promise(r=>setTimeout(r,30));return result}
  await new Promise(r=>setTimeout(r,50))
 }
 throw Error('SQL/Mongo fixture timed out')
}
try{
 await mysql.query('CREATE DATABASE '+db+' CHARACTER SET utf8mb4')
 await mysql.query('CREATE TABLE '+db+'.users (id BIGINT UNSIGNED NOT NULL PRIMARY KEY,amount DECIMAL(30,8),payload VARBINARY(16),name VARCHAR(100),note VARCHAR(100)) ENGINE=InnoDB')
 await mysql.execute('INSERT INTO '+db+'.users VALUES(?,?,?,?,?)',['18446744073709551615','12345678901234567890.12345678',Buffer.from([0,255,128]),'中文',null])
 const toMongo:MigrationRequest={source:{connectionId:'sql',database:db},target:{connectionId:'mongo',database:docDb},mode:'structure-data',objects:['users']}
 assert.equal((await run(toMongo)).rowsCommitted,1)
 const doc=await mongo.db(docDb).collection('users').findOne({},{promoteValues:false})
 assert(doc);assert.equal(String(doc.id),'18446744073709551615');assert.equal(String(doc.amount),'12345678901234567890.12345678');assert.equal(doc.name,'中文');assert.equal(doc.note,null)
 assert.deepEqual(Buffer.from(doc.payload.buffer),Buffer.from([0,255,128]))
 const mapped={...toMongo,target:{connectionId:'mongo',database:dst},mode:'data' as const,policy:'upsert' as const,mappings:[{source:'users',target:'renamed',fields:[{source:'id',target:'_id',conversion:'text' as const},{source:'name',target:'name',conversion:'auto' as const}]}]}
 assert.equal((await run(mapped)).rowsCommitted,1)
 await mysql.query("UPDATE "+db+".users SET name='updated'")
 assert.equal((await run(mapped)).rowsCommitted,1)
 assert.equal((await mongo.db(dst).collection('renamed').findOne({}))?.name,'updated')
 assert.equal(await mongo.db(dst).collection('renamed').countDocuments(),1)
 const s=mongo.db(docDb),t=mongo.db(dst)
 const source=await s.createCollection('documents',{validator:{n:{$gt:0}}})
 await source.createIndex({n:1},{name:'source_idx'})
 await source.insertOne({_id:new BSON.ObjectId(),n:1,payload:new BSON.Binary(Buffer.alloc(5*1024*1024,42))})
 const target=await t.createCollection('documents',{validator:{n:{$gte:1}}})
 await target.createIndex({n:-1},{name:'target_idx'})
 const copy:MigrationRequest={source:{connectionId:'mongo',database:docDb},target:{connectionId:'alias',database:dst},mode:'data',objects:['documents']}
 assert.equal((await run(copy)).rowsCommitted,1)
 const indexes=await target.listIndexes().toArray();assert(indexes.some(i=>i.name==='target_idx'));assert(!indexes.some(i=>i.name==='source_idx'))
 assert.deepEqual((await t.listCollections({name:'documents'},{nameOnly:false}).toArray())[0]?.options?.validator,{n:{$gte:1}})
 const a=await source.findOne({},{raw:true}),b=await target.findOne({},{raw:true});assert(Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.equals(b),'Large BSON document must remain byte-exact')
 const advanced=await s.createCollection('advanced',{validator:{n:{$gt:0}}})
 await advanced.createIndex({expires:1},{expireAfterSeconds:3600,name:'expiry'})
 await advanced.insertOne({n:2,expires:new Date(Date.now()+86400000)})
 assert.equal((await run({...copy,mode:'structure-data',objects:['advanced']})).rowsCommitted,1)
 assert.deepEqual((await t.listCollections({name:'advanced'},{nameOnly:false}).toArray())[0]?.options?.validator,{n:{$gt:0}})
 assert.equal((await t.collection('advanced').listIndexes().toArray()).find(i=>i.name==='expiry')?.expireAfterSeconds,3600)
 await assert.rejects(()=>service.preview(owner,{...copy,target:{connectionId:'alias',database:docDb}}),/MIGRATION_SAME_TARGET/)
 console.log((replica?'Replica set: ':'Standalone: ')+'MySQL -> MongoDB: automatic collection creation, exact BIGINT/DECIMAL/binary/Unicode/null, explicit rename/upsert. MongoDB URI: independent indexes/validators, 5 MiB exact BSON, validator/TTL creation, alias self-copy protection passed.')
}finally{
 await service.closeAll()
 await mysql.query('DROP DATABASE IF EXISTS '+db).catch(()=>{});await mysql.end()
 await mongo.db(docDb).dropDatabase().catch(()=>{});await mongo.db(dst).dropDatabase().catch(()=>{});await mongo.close()
}

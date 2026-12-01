import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {BSON} from 'mongodb'
import {SessionManager} from '../src/main/connections/manager'
import {newConnectionConfig} from '../src/shared/connection-form'
import {newCollectionSettings} from '../src/shared/collection-design'
import {addMongoSchemaField,addMongoSchemaItems,setMongoSchemaRequired,updateMongoSchemaKeyword,updateMongoSchemaKeywords} from '../src/shared/mongo-schema'
import type {ConnectionConfig,DatabaseOperation} from '../src/shared/types'

if(process.env.DBEX_M11_ENGINE!=='mongodb'){console.log('MongoDB visual schema native fixture applies only to MongoDB');process.exit(0)}
const local=process.env.DBEX_DESIGN_LOCAL_FIXTURE==='1',port=Number(process.env.DBEX_M11_PORT),tlsDir=process.env.DBEX_M11_TLS_DIR
if(!Number.isInteger(port)||port<1024||port>65535||!local&&(!tlsDir||!process.env.DBEX_M11_PASSWORD))throw Error('Explicit disposable loopback MongoDB fixture required')
const config:ConnectionConfig={...newConnectionConfig('mongodb'),name:'MongoDB visual schema fixture',host:'127.0.0.1',port,username:process.env.DBEX_M11_USERNAME||(local?'':'dbex'),password:process.env.DBEX_M11_PASSWORD||'',...(tlsDir?{tls:{enabled:true,servername:'localhost',caPath:join(tlsDir,'ca.pem'),certPath:join(tlsDir,'client.pem'),keyPath:join(tlsDir,'client.key')}}:{})}
const manager=new SessionManager(),database='dbex_schema_'+randomBytes(6).toString('hex')
let cleanup:()=>Promise<unknown>=async()=>{}
try{
 const session=await manager.connect(config),execute=(op:DatabaseOperation)=>manager.execute(session.id,op)
 await manager.setWriteAccess(session.id,true)
 const root=['$and',1,'$jsonSchema']
 let validator=JSON.stringify({$and:[{$expr:{$gte:['$age',18]}},{$jsonSchema:{bsonType:'object',properties:{_id:{bsonType:'objectId'}},anyOf:[{required:['name']},{required:['alias']}]}}]})
 validator=addMongoSchemaField(validator,root,'name','string')
 validator=setMongoSchemaRequired(validator,root,'name',true)
 validator=updateMongoSchemaKeywords(validator,[...root,'properties','name'],{minLength:2,maxLength:40})
 validator=addMongoSchemaField(validator,root,'age','int')
 validator=setMongoSchemaRequired(validator,root,'age',true)
 validator=updateMongoSchemaKeywords(validator,[...root,'properties','age'],{minimum:18,maximum:120})
 validator=addMongoSchemaField(validator,root,'tags','array')
 validator=addMongoSchemaItems(validator,[...root,'properties','tags'])
 validator=updateMongoSchemaKeyword(validator,[...root,'properties','tags','items'],'enum',['red','green'])
 validator=updateMongoSchemaKeywords(validator,[...root,'properties','tags'],{minItems:1,maxItems:3,uniqueItems:true})
 validator=addMongoSchemaField(validator,root,'address','object')
 validator=addMongoSchemaField(validator,[...root,'properties','address'],'zip','string')
 validator=updateMongoSchemaKeyword(validator,[...root,'properties','address','properties','zip'],'pattern','^[0-9]{5}$')
 validator=updateMongoSchemaKeyword(validator,root,'additionalProperties',false)
 const settings={...newCollectionSettings(),validator}
 await execute({action:'mongo.createCollection',database,entity:'visual',settings,confirmed:true})
 cleanup=()=>execute({action:'mongo.dropDatabase',database,confirmed:true})
 const insert=(document:unknown)=>execute({action:'mongo.insert',database,entity:'visual',documents:[JSON.stringify(document)],confirmed:true})
 const good={name:'Jo',age:25,tags:['red'],address:{zip:'12345'}}
 await insert(good)
 for(const invalid of [{...good,age:16},{...good,tags:['blue']},{...good,tags:['red','red']},{...good,address:{zip:'wrong'}},{...good,extra:true},{...good,name:null}])await assert.rejects(insert(invalid),/validation|验证|121/i)
 const original=(await execute({action:'mongo.collectionDesign',database,entity:'visual'})).collectionDesign!
 const edited=updateMongoSchemaKeyword(original.settings.validator,[...root,'properties','name'],'minLength',4)
 await execute({action:'mongo.alterCollection',database,entity:'visual',baseline:original,settings:{...original.settings,validator:edited},confirmed:true})
 await assert.rejects(execute({action:'mongo.alterCollection',database,entity:'visual',baseline:original,settings,confirmed:true}),/结构已变化/)
 await assert.rejects(insert(good),/validation|验证|121/i)
 await insert({...good,name:'Jordan'})
 const after=(await execute({action:'mongo.collectionDesign',database,entity:'visual'})).collectionDesign!
 const native=BSON.EJSON.parse(after.settings.validator,{relaxed:true})
 assert.deepEqual(native.$and[0],JSON.parse(validator).$and[0])
 assert.deepEqual(native.$and[1].$jsonSchema.anyOf,[{required:['name']},{required:['alias']}])
 assert.equal(native.$and[1].$jsonSchema.properties.name.minLength,4)
 assert((await execute({action:'mongo.find',database,entity:'visual',limit:10})).documents?.some(document=>BSON.EJSON.parse(document).name==='Jo'))
 console.log('MongoDB visual Schema native create/alter, nested object/array constraints, raw rules retained, stale revision rejection and existing documents preserved passed')
}finally{try{await cleanup()}finally{await manager.closeAll()}}

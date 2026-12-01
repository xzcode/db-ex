import test from 'node:test'
import assert from 'node:assert/strict'
import {addMongoJsonSchema,addMongoSchemaField,addMongoSchemaItems,mongoSchemaAt,mongoSchemaLocations,mongoSchemaNodes,parseMongoSchemaJson,parseMongoValidator,removeMongoSchemaField,renameMongoSchemaField,setMongoSchemaRequired,updateMongoSchemaKeyword,updateMongoSchemaKeywords} from '../src/shared/mongo-schema'

test('visual schema edits retain logical predicates, unknown keywords and exact Extended JSON values',()=>{
 const input={$and:[{$expr:{$gt:['$credit','$debit']}},{$jsonSchema:{bsonType:'object',required:['name'],additionalProperties:{bsonType:'string'},dependencies:{name:['legacy']},properties:{name:{bsonType:['string','null'],minLength:2,allOf:[{maxLength:40}]},balance:{bsonType:'long',minimum:{$numberLong:'9007199254740993'}}}}}],tenant:{$eq:'fixture'}}
 const text=JSON.stringify(input),doc=parseMongoValidator(text),location=mongoSchemaLocations(doc)[0]!
 assert.deepEqual(location.path,['$and',1,'$jsonSchema'])
 const next=JSON.parse(updateMongoSchemaKeyword(text,[...location.path,'properties','name'],'description','Customer name'))
 const expected=structuredClone(input)
 Object.assign(expected.$and[1]!.$jsonSchema!.properties.name,{description:'Customer name'})
 assert.deepEqual(next,expected)
 assert.equal(parseMongoValidator(text).tenant instanceof Object,true)
 assert.equal(JSON.stringify(input),text)
})

test('nested object and array fields support required, rename and removal without dropping sibling rules',()=>{
 let text=addMongoJsonSchema('{"active":true}')
 const root=['$jsonSchema']
 text=addMongoSchemaField(text,root,'contacts','array')
 const array=[...root,'properties','contacts']
 text=addMongoSchemaItems(text,array)
 const item=[...array,'items']
 text=updateMongoSchemaKeyword(text,item,'bsonType','object')
 text=addMongoSchemaField(text,item,'address','string')
 text=setMongoSchemaRequired(text,item,'address',true)
 text=renameMongoSchemaField(text,item,'address','email')
 text=updateMongoSchemaKeywords(text,[...item,'properties','email'],{minLength:3,maxLength:100,pattern:'@'})
 const schema=mongoSchemaAt(parseMongoValidator(text),item)
 assert.deepEqual(schema.required,['email'])
 assert.deepEqual(schema.properties,{email:{bsonType:'string',minLength:3,maxLength:100,pattern:'@'}})
 assert(mongoSchemaNodes(parseMongoValidator(text),root).some(row=>row.label==='email'&&row.required&&row.depth===3))
 assert.throws(()=>addMongoSchemaItems(text,array),/已存在/)
 text=removeMongoSchemaField(text,item,'email')
 assert.equal(mongoSchemaAt(parseMongoValidator(text),item).required,undefined)
 assert.equal(parseMongoValidator(text).active,true)
})

test('multiple logical schema branches remain separate and a new root schema preserves existing validation',()=>{
 const input={$or:[{$jsonSchema:{bsonType:'object',properties:{x:{bsonType:'string'}}}},{$and:[{$jsonSchema:{required:['legacy']}},{legacy:true}]}]}
 let text=JSON.stringify(input)
 assert.deepEqual(mongoSchemaLocations(parseMongoValidator(text)).map(v=>v.path),[['$or',0,'$jsonSchema'],['$or',1,'$and',0,'$jsonSchema']])
 text=updateMongoSchemaKeyword(text,['$or',0,'$jsonSchema','properties','x'],'maxLength',10)
 assert.deepEqual(JSON.parse(text).$or[1],input.$or[1])
 const added=JSON.parse(addMongoJsonSchema(text))
 assert.deepEqual(added.$or,JSON.parse(text).$or)
 assert.throws(()=>addMongoJsonSchema(JSON.stringify(added)),/已存在/)
})

test('visual entry rejects lossy JSON while canonical EJSON stays exact',()=>{
 for(const input of ['{"a":1,"a":2}','{"a":{"b":1,"b":2}}','{"a":9007199254740993}','{"a":1.0000000000000001}','{"a":1e-999}','{"a":-0}','{"a":1e999}'])assert.throws(()=>parseMongoValidator(input),/MONGO_SCHEMA/)
 const text='{"a":{"$numberDecimal":"1.0000000000000001"},"b":{"$numberLong":"9223372036854775807"},"c":1.2500,"d":1e-4}'
 assert.deepEqual(parseMongoValidator(text),JSON.parse(text))
 assert.throws(()=>parseMongoValidator('[]'),/JSON 对象/)
 assert.throws(()=>parseMongoSchemaJson('undefined'),/有效的 JSON/)
})

test('keyword patches validate ranges together and do not erase native advanced options',()=>{
 const text=JSON.stringify({$jsonSchema:{properties:{rating:{bsonType:'int',minimum:1,maximum:5,title:'Native',multipleOf:1,not:{enum:[3]}}}}})
 const path=['$jsonSchema','properties','rating']
 const next=JSON.parse(updateMongoSchemaKeywords(text,path,{minimum:10,maximum:20}))
 assert.deepEqual(next.$jsonSchema.properties.rating,{bsonType:'int',minimum:10,maximum:20,title:'Native',multipleOf:1,not:{enum:[3]}})
 for(const patch of [{minimum:8},{multipleOf:0},{minLength:-1},{enum:[]},{enum:['a','a']},{bsonType:'integer'},{bsonType:['int','int']}])assert.throws(()=>updateMongoSchemaKeywords(text,path,patch),/MONGO_SCHEMA/)
 assert.equal(mongoSchemaAt(parseMongoValidator(updateMongoSchemaKeyword(text,path,'minimum',undefined)),path).minimum,undefined)
})

test('literal property names including prototype keys are safe and cannot traverse inherited objects',()=>{
 let text=addMongoJsonSchema('{}')
 const root=['$jsonSchema']
 text=addMongoSchemaField(text,root,'__proto__','object')
 text=addMongoSchemaField(text,[...root,'properties','__proto__'],'constructor','string')
 text=setMongoSchemaRequired(text,root,'__proto__',true)
 assert.equal(({} as Record<string,unknown>).polluted,undefined)
 assert.deepEqual(mongoSchemaAt(parseMongoValidator(text),[...root,'properties','__proto__']).properties,{constructor:{bsonType:'string'}})
 text=renameMongoSchemaField(text,root,'__proto__','prototype')
 assert.deepEqual(mongoSchemaAt(parseMongoValidator(text),root).required,['prototype'])
 assert.throws(()=>mongoSchemaAt(parseMongoValidator('{}'),['constructor']),/字段已变化/)
 assert.throws(()=>addMongoSchemaField(text,root,'prototype'),/已存在/)
 assert.throws(()=>addMongoSchemaField(text,root,'bad\0name'),/空字符/)
})

test('required names without visual properties and tuple array schemas survive unrelated editing',()=>{
 const text=JSON.stringify({$jsonSchema:{required:['legacy','x'],properties:{x:{bsonType:'array',items:[{bsonType:'string'},{bsonType:'int'}],additionalItems:false}},patternProperties:{'^legacy':{bsonType:'string'}}}})
 const next=setMongoSchemaRequired(text,['$jsonSchema'],'x',false)
 assert.deepEqual(JSON.parse(next).$jsonSchema.required,['legacy'])
 assert.deepEqual(JSON.parse(next).$jsonSchema.properties,JSON.parse(text).$jsonSchema.properties)
 assert.equal(mongoSchemaNodes(parseMongoValidator(text),['$jsonSchema']).length,4)
})

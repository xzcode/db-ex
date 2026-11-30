import {BSON,type Document} from 'mongodb'
import {syncError,type StoredCompareRecord} from './sync-values'
export * from './sync-values'
export function bsonRecord(raw:Buffer):StoredCompareRecord{
 const doc=BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true})
 if(!Object.hasOwn(doc,'_id')||!Buffer.from(BSON.serialize(doc)).equals(raw))throw syncError('无法无损读取 BSON')
 return {key:JSON.parse(BSON.EJSON.stringify(doc._id,{relaxed:false})),value:JSON.parse(BSON.EJSON.stringify(doc,{relaxed:false})),rawBson:raw.toString('base64')}
}
export function bsonDocument(record:StoredCompareRecord):Document{
 if(!record.rawBson)throw syncError('无法无损读取 BSON')
 const raw=Buffer.from(record.rawBson,'base64'),doc=BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true})
 if(!Buffer.from(BSON.serialize(doc)).equals(raw)||!Object.hasOwn(doc,'_id'))throw syncError('无法无损读取 BSON')
 return doc
}
/** A server-side compare-and-swap with root value, field order and recursive
 * BSON type guards. Reject representations that cannot be checked exactly
 * by these expressions (e.g. regex, NaN, negative zero, legacy BSON types).
 * The source document is validated too, before it is written. */
export function bsonExactFilter(doc:Document):Document{
 const checks:Document[]=[{$eq:['$$ROOT',{$literal:doc}]}]
 let nodes=0
 const walk=(v:unknown,path:unknown,depth:number)=>{
  if(++nodes>1500||depth>50)throw syncError('文档类型或复杂度需要人工审核')
  let type:string
  if(v===null)type='null'
  else if(typeof v==='string')type='string'
  else if(typeof v==='boolean')type='bool'
  else if(Array.isArray(v)){
   type='array'
   for(const [i,x] of v.entries())walk(x,{$arrayElemAt:[path,i]},depth+1)
  }else if(v instanceof BSON.Int32)type='int'
  else if(v instanceof BSON.Timestamp)type='timestamp'
  else if(v instanceof BSON.Long)type='long'
  else if(v instanceof BSON.Double){
   if(!Number.isFinite(v.value)||Object.is(v.value,-0)||v.value===0)throw syncError('文档类型或复杂度需要人工审核')
   type='double'
  }else if(v instanceof BSON.Decimal128){
   if(/NaN|Inf/i.test(v.toString())||Number(v.toString())===0)throw syncError('文档类型或复杂度需要人工审核')
   type='decimal'
   checks.push({$eq:[{$convert:{input:path,to:'string',onError:null,onNull:null}},v.toString()]})
  }else if(v instanceof BSON.ObjectId)type='objectId'
  else if(v instanceof BSON.Binary)type='binData'
  else if(v instanceof Date&&Number.isFinite(v.getTime()))type='date'
  else if(v instanceof BSON.MinKey)type='minKey'
  else if(v instanceof BSON.MaxKey)type='maxKey'
  else if(v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype){
   type='object'
   for(const [k,x] of Object.entries(v))walk(x,{$getField:{field:{$literal:k},input:path}},depth+1)
  }else throw syncError('文档类型或复杂度需要人工审核')
  checks.push({$eq:[{$type:path},type]})
 }
 walk(doc,'$$ROOT',0)
 const filter={_id:{$eq:doc._id},$expr:{$and:checks}}
 // Avoid oversized predicates and write messages; large docs remain review-only.
 if(BSON.calculateObjectSize(filter)>8*1024*1024)throw syncError('文档类型或复杂度需要人工审核')
 return filter
}


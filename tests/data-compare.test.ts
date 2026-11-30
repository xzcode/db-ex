import test from 'node:test'
import assert from 'node:assert/strict'
import {CompareLedger} from '../src/main/data-compare/ledger'
import {normalizeCompareRequest,comparePairSupported} from '../src/shared/data-compare'
import {readFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {translate,localizeMessage} from '../src/shared/i18n'
const source={connectionId:'s',database:'main',entity:'a'},target={connectionId:'t',database:'main',entity:'b'}
test('compare validates explicit object identities and unique comparison field names',()=>{
 assert(comparePairSupported('mysql','mariadb'));assert(!comparePairSupported('sqlite','mysql'))
 assert.deepEqual(normalizeCompareRequest({source,target,keys:['id']}),{source,target,keys:['id']})
 assert.throws(()=>normalizeCompareRequest({source,target:source}),/DATA_COMPARE/)
 assert.throws(()=>normalizeCompareRequest({source,target,keys:['a','a']}),/DATA_COMPARE/)
 assert.throws(()=>normalizeCompareRequest({source,target,redisPattern:'*'}),/DATA_COMPARE/)
 assert.throws(()=>normalizeCompareRequest({source:{connectionId:'bad id',database:'main',entity:'a'},target}),/DATA_COMPARE/)
})
test('encrypted disk ledger matches typed keys and all records, pages and reveals differences only on request',async()=>{
 const before=new Set(await readdir(tmpdir())),ledger=await CompareLedger.create(),signal=new AbortController().signal
 const folder=(await readdir(tmpdir())).find(n=>n.startsWith('dbex-compare-')&&!before.has(n))
 assert(folder)
 const record=(key:unknown,value:Record<string,unknown>)=>({key,value})
 const marker='PRIVATE_COMPARE_FIXTURE_987654321'
 try{
  await ledger.add(0,record({id:{$dbexInteger:'9223372036854775807'}},{v:marker}),signal)
  await ledger.add(0,record({id:2},{v:null}),signal)
  await ledger.add(0,record({id:3},{v:{$numberInt:'7'}}),signal)
  await ledger.add(0,record({id:4},{v:{$dbexBinary:'AP8='}}),signal)
  await ledger.add(1,record({id:2},{v:null}),signal)
  await ledger.add(1,record({id:3},{v:{$numberLong:'7'}}),signal)
  await ledger.add(1,record({id:4},{v:{$dbexBinary:'AP8='}}),signal)
  await ledger.add(1,record({id:5},{v:'target'}),signal)
  await ledger.finish(signal)
  assert.deepEqual(ledger.counts,{sourceOnly:1,targetOnly:1,changed:1,same:2})
  assert.equal(ledger.page('all',0,1).total,3)
  assert.equal(ledger.page('all',1,1).items.length,1)
  const diff=ledger.detail(ledger.page('changed',0,50).items[0]!.id)
  assert.deepEqual(diff.changedFields,['v']);assert.match(diff.source!,/\$numberInt/);assert.match(diff.target!,/\$numberLong/)
  assert.match(ledger.page('source-only',0,50).items[0]!.key,/9223372036854775807/)
  assert.equal((await readFile(join(tmpdir(),folder,'compare.sqlite'))).includes(Buffer.from(marker)),false)
  assert.throws(()=>ledger.page('all',0,201),/DATA_COMPARE/)
  assert.throws(()=>ledger.detail(9999),/DATA_COMPARE/)
 }finally{await ledger.close()}
 assert(!(await readdir(tmpdir())).includes(folder))
})
test('ledger rejects duplicate keys, detects SCAN changes and aborts on cancellation',async()=>{
 const ledger=await CompareLedger.create(),controller=new AbortController()
 try{
  const record={key:'a',value:{v:1}}
  await ledger.add(0,record,controller.signal)
  await assert.rejects(ledger.add(0,record,controller.signal),/DATA_COMPARE/)
  assert.equal((await ledger.add(0,record,controller.signal,true)).accepted,false)
  await assert.rejects(ledger.add(0,{...record,value:{v:2}},controller.signal,true),/DATA_COMPARE/)
  controller.abort();await assert.rejects(ledger.finish(controller.signal),/CANCELLED/)
 }finally{await ledger.close()}
})
test('comparison UI and diagnostics have English fallback and Traditional Chinese',()=>{
 assert.equal(translate('en','数据比较'),'Data comparison')
 assert.equal(translate('zh-TW','数据比较'),'資料比較')
 assert.equal(translate('ja','数据比较'),'データ比較')
 assert.equal(translate('de','开始比较'),'Start comparison')
 assert.equal(localizeMessage('en','DATA_COMPARE: 比较键不能为空'),'DATA_COMPARE: Comparison keys cannot be null.')
})

test('batch and immutable plan selection reject duplicate objects, kinds and IDs',async()=>{
 const {normalizeCompareBatch,normalizeSyncRequest}=await import('../src/shared/data-compare')
 const id='12345678-1234-4123-8123-123456789012'
 const request={source,target}
 assert.deepEqual(normalizeCompareBatch([request]),[request])
 assert.throws(()=>normalizeCompareBatch([request,request]),/DATA_COMPARE/)
 const plan=normalizeSyncRequest({selections:[{comparisonId:id,kinds:['changed'],ids:[3,1,2]}]})
 assert.deepEqual(plan.selections[0]?.ids,[1,2,3])
 assert.throws(()=>normalizeSyncRequest({selections:[{comparisonId:id,kinds:['changed'],ids:[1,1]}]}),/DATA_SYNC/)
 assert.throws(()=>normalizeSyncRequest({selections:[{comparisonId:id,kinds:['changed','changed']}]}),/DATA_SYNC/)
})
test('named comparison presets preserve batch requests without storing unrelated credentials',async()=>{
 const {ComparePresetStore}=await import('../src/main/storage/compare-presets')
 let stored:import('../src/shared/data-compare').ComparePreset[]=[]
 const io={async read(){return structuredClone(stored)},async write(values:typeof stored){stored=structuredClone(values)}}
 const presets=new ComparePresetStore(io),requests=[{source:{...source,password:'do-not-store'},target}]
 const first=await presets.save({name:'Batch 1',requests,password:'do-not-store'})
 const second=await presets.save({name:'Batch 2',requests})
 assert.equal((await presets.list()).length,2);assert(!JSON.stringify(stored).includes('do-not-store'))
 await assert.rejects(presets.save({name:'batch 1',requests}),/DATA_COMPARE/)
 const updated=await presets.save({name:'Updated',requests},first.id)
 assert.equal(updated.id,first.id)
 await presets.remove(second.id)
 assert.deepEqual(await new ComparePresetStore(io).list(),[updated])
})
test('Mongo atomic guard keeps nested numeric types and rejects unsafe BSON representations',async()=>{
 const {BSON}=await import('mongodb'),{bsonExactFilter,bsonRecord,bsonDocument,sameRecord}=await import('../src/main/data-compare/sync-record')
 const id=new BSON.ObjectId('64b000000000000000000001')
 const doc={_id:id,nested:[{v:new BSON.Int32(7)},BSON.Long.fromString('7')],d:BSON.Decimal128.fromString('1.2300')}
 const filter=bsonExactFilter(doc),json=JSON.stringify(filter)
 assert(json.includes('"int"'));assert(json.includes('"long"'));assert(json.includes('"decimal"'));assert(json.includes('1.2300'))
 const raw=Buffer.from(BSON.serialize(doc)),stored=bsonRecord(raw)
 assert(Buffer.from(BSON.serialize(bsonDocument(stored))).equals(raw))
 assert(sameRecord(stored,bsonRecord(raw)))
 const changed=bsonRecord(Buffer.from(BSON.serialize({...doc,nested:[{v:BSON.Long.fromString('7')},BSON.Long.fromString('7')]})))
 assert(!sameRecord(stored,changed))
 assert.throws(()=>bsonExactFilter({_id:id,v:new BSON.Double(-0)}),/DATA_SYNC/)
 assert.throws(()=>bsonExactFilter({_id:id,v:new BSON.BSONRegExp('x')}),/DATA_SYNC/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {redisBytes,redisEncode,redisTranscode,redisStringChange} from '../src/shared/redis-binary'
import {redisKeyDefinition,redisMemberDefinition} from '../src/shared/redis-design'

test('Redis byte encodings round-trip NUL, invalid UTF-8, BOM, and every byte without aliases',()=>{
 const bytes=Uint8Array.from({length:256},(_,i)=>i)
 for(const encoding of ['hex','base64'] as const)assert.deepEqual(redisBytes({encoding,value:redisEncode(bytes,encoding)}),bytes)
 assert.equal(redisTranscode('00 ff 80 0a','hex','base64'),'AP+ACg==')
 assert.equal(redisTranscode('AP+ACg==','base64','hex'),'00ff800a')
 assert.equal(redisTranscode('\ufeff你好\0','utf8','utf8'),'\ufeff你好\0')
 assert.throws(()=>redisTranscode('/w==','base64','utf8'),/REDIS_BYTES/)
 for(const value of ['A','AAAA=','AB==','A===','AP-ACg==','AA==\n'])assert.throws(()=>redisBytes({encoding:'base64',value}),/REDIS_BYTES/)
 for(const value of ['f','0x00','zz'])assert.throws(()=>redisBytes({encoding:'hex',value}),/REDIS_BYTES/)
 assert.throws(()=>redisBytes({encoding:'utf8',value:'\ud800'}),/REDIS_BYTES/)
})

test('Redis range edits preserve exact byte length and reject truncated whole-value originals',()=>{
 const change=redisStringChange('key',{encoding:'hex',value:'00ff'},{offset:65536,length:65538,value:{encoding:'base64',value:'AQI='}})
 assert.equal(change.whole,false);assert.equal(change.offset,65536);assert.equal(change.value,'AP8=')
 assert.throws(()=>redisStringChange('key',{encoding:'hex',value:'00'},{offset:65536,length:65538,value:{encoding:'base64',value:'AQI='}}),/分页/)
 const whole=redisStringChange('key',{encoding:'utf8',value:'longer'},{offset:0,length:2,value:{encoding:'hex',value:'0102'}})
 assert.equal(whole.whole,true)
 assert.throws(()=>redisStringChange('key',{encoding:'utf8',value:''},{offset:5,length:3,value:{encoding:'hex',value:'0102'}}),/REDIS_BYTES/)
})

test('Redis binary create/member plans carry exact arguments and keep scores and indices textual',()=>{
 const definition=redisKeyDefinition({key:'key',type:'hash',ttl:60,encoding:'hex',value:'',rows:[{field:'00ff',value:'8000',score:'0'}]})
 assert.deepEqual(definition.args,['AP8=','gAA=']);assert.deepEqual(definition.binaryArguments,[0,1])
 assert.throws(()=>redisKeyDefinition({key:'key',type:'hash',ttl:60,encoding:'hex',value:'',rows:[{field:'00ff',value:'80',score:'0'},{field:'00 FF',value:'00',score:'0'}]}),/OBJECT_DESIGN/)
 const edit=redisMemberDefinition({key:'key',type:'zset',mode:'update',encoding:'hex',originalEncoding:'base64',rename:true,row:{field:'',value:'00ff',score:'2.5'},original:{member:'gA==',score:'1'}})
 assert.deepEqual(edit.args,['gA==','1','2.5','AP8=']);assert.deepEqual(edit.binaryArguments,[0,3])
})

test('Redis indexed list insert/delete require length and exact observed bytes; stream deletion carries fields',()=>{
 const definition={key:'key',type:'list',mode:'delete',encoding:'hex',originalEncoding:'base64',row:{field:'',value:'',score:'0'},original:{index:'1',value:'/w=='}} as const
 assert.throws(()=>redisMemberDefinition(definition),/OBJECT_DESIGN/)
 assert.deepEqual(redisMemberDefinition({...definition,expectedLength:3}).args,['1','/w=='])
 const insertion=redisMemberDefinition({...definition,mode:'add',position:'before',expectedLength:3,row:{field:'',value:'00',score:'0'}})
 assert.deepEqual(insertion.args,['1','/w==','AA=='])
 const stream=redisMemberDefinition({key:'key',type:'stream',mode:'delete',encoding:'base64',originalEncoding:'base64',row:{field:'',value:'',score:'0'},original:{id:'1-0',fields:'["AP8=","gA=="]'}})
 assert.deepEqual(stream.args,['1-0','AP8=','gA=='])
})

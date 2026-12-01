import test from 'node:test'
import assert from 'node:assert/strict'
import {newTableColumn} from '../src/shared/table-designer'
import {createDesignStatements,compileDesignChanges,type TableDesignSnapshot} from '../src/shared/object-design'
import {normalizeCollectionSettings,newCollectionSettings} from '../src/shared/collection-design'
import {redisKeyDefinition,redisMemberDefinition} from '../src/shared/redis-design'
const col={...newTableColumn('mysql','note'),type:'VARCHAR',parameters:'64'}
const snapshot:TableDesignSnapshot={kind:'mysql',database:'app',entity:'items',revision:'fixture',engine:'InnoDB',definition:'CREATE TABLE items (...)',columns:[{name:'id',type:'BIGINT',key:true,nullable:false},{name:'note',type:'VARCHAR(64)',nullable:true,key:false,draft:col}],indexes:[{name:'note_idx',columns:['note'],definition:'INDEX (note)',droppable:true}],constraints:[],options:{},writable:true}
test('object designer stages explicit native create with composite indexes and foreign keys',()=>{
 const draft={name:'items',columns:[newTableColumn('mysql','id',true),col],indexes:[{name:'note_idx',columns:[{name:'note',direction:'DESC' as const}],unique:false}],foreignKeys:[{name:'fk',columns:['id'],parent:'parent',parentColumns:['id'],onDelete:'CASCADE' as const,onUpdate:'RESTRICT' as const}]}
 const [sql]=createDesignStatements('mysql','app',draft)
 assert.match(sql!,/KEY .*note_idx.*note.* DESC/)
 assert.match(sql!,/REFERENCES .*app.*parent/)
 assert.throws(()=>createDesignStatements('mysql','app',{...draft,indexes:[{...draft.indexes[0]!,columns:[{name:'missing',direction:'ASC'}]}]}),/OBJECT_DESIGN/)
})
test('object designer refuses dependent field removal, repeated edits and forged type changes',()=>{
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'drop-column',name:'note'}]),/OBJECT_DESIGN/)
 const sql=compileDesignChanges(snapshot,[{kind:'drop-index',name:'note_idx'},{kind:'drop-column',name:'note'}])
 assert.equal(sql.length,1);assert.match(sql[0]!,/DROP INDEX/);assert.match(sql[0]!,/DROP COLUMN/)
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'modify-column',name:'note',column:{...col,type:'VARCHAR); DROP TABLE x'}}]),/TABLE_DESIGN/)
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'rename-column',name:'note',next:'other'},{kind:'drop-column',name:'other'}]),/OBJECT_DESIGN/)
})
test('collection and key designers validate native object settings and guarded member shapes',()=>{
 assert.throws(()=>normalizeCollectionSettings({...newCollectionSettings(),validator:'[]'},true),/OBJECT_DESIGN/)
 assert.throws(()=>normalizeCollectionSettings({...newCollectionSettings(),capped:true,size:4096},false),/OBJECT_DESIGN/)
 const d={key:'fixture',type:'hash',ttl:120,value:'',rows:[{field:'name',value:'value',score:'0'}]}
 assert.deepEqual(redisKeyDefinition(d).args,['name','value'])
 assert.throws(()=>redisKeyDefinition({...d,ttl:0}),/OBJECT_DESIGN/)
 assert.throws(()=>redisKeyDefinition({...d,rows:[...d.rows,...d.rows]}),/OBJECT_DESIGN/)
 assert.deepEqual(redisMemberDefinition({key:'fixture',type:'hash',mode:'update',row:d.rows[0],original:{field:'name',value:'old'}}).args,['name','old','value'])
 assert.throws(()=>redisMemberDefinition({key:'fixture',type:'list',mode:'delete',row:d.rows[0],original:{index:'1',value:'old'}}),/OBJECT_DESIGN/)
})

test('primary-key order, native field order and structured CHECK definitions compile without raw input',()=>{
 const base={...snapshot,primaryKeys:['id'],options:{checkConstraints:'true'},columns:[snapshot.columns[0]!,{...snapshot.columns[1]!,nativeDefinition:'\u0060note\u0060 varchar(64) DEFAULT NULL'}]}
 const region={...newTableColumn('mysql','region'),type:'VARCHAR',parameters:'16',nullable:false,defaultMode:'literal' as const,defaultValue:'global'}
 const [sql]=compileDesignChanges(base,[{kind:'add-column',column:region},{kind:'set-primary',columns:['id','region']},{kind:'move-column',name:'note',after:null},{kind:'add-check',check:{name:'region_check',column:'region',operator:'!=',valueType:'text',value:''}}])
 assert.match(sql!,/DROP PRIMARY KEY/)
 assert.match(sql!,/ADD PRIMARY KEY \(\x60id\x60, \x60region\x60\)/)
 assert.match(sql!,/DEFAULT NULL FIRST/)
 assert.match(sql!,/CHECK \(\x60region\x60 != ''\)/)
 assert.throws(()=>compileDesignChanges(base,[{kind:'set-primary',columns:['note']}]),/OBJECT_DESIGN/)
 assert.throws(()=>compileDesignChanges(base,[{kind:'add-check',check:{name:'unsafe',column:'id',operator:'>',valueType:'number',value:'1); DROP TABLE items'}}]),/OBJECT_DESIGN/)
 assert.throws(()=>compileDesignChanges({...base,options:{checkConstraints:'false'}},[{kind:'add-check',check:{name:'bad',column:'id',operator:'>',valueType:'number',value:'0'}}]),/服务器版本/)
})

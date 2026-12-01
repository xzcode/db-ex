import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {SessionManager} from '../src/main/connections/manager'
import {newConnectionConfig} from '../src/shared/connection-form'
import {compileDesignChanges,type TableChange,type TableDesignSnapshot} from '../src/shared/object-design'
import type {DatabaseOperation} from '../src/shared/types'
const folder=await mkdtemp(join(tmpdir(),'dbex-rebuild-')),path=join(folder,'fixture.sqlite')
const db=new DatabaseSync(path)
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE parent(id INTEGER PRIMARY KEY); INSERT INTO parent VALUES(1); CREATE TABLE audit(note TEXT); CREATE TABLE items(id INTEGER PRIMARY KEY AUTOINCREMENT,note TEXT NOT NULL DEFAULT 'original',amount INTEGER NOT NULL CHECK(amount>=0),payload BLOB,parent_id INTEGER,CONSTRAINT fk_parent FOREIGN KEY(parent_id) REFERENCES parent(id),CONSTRAINT note_check CHECK(length(note)>0)); CREATE INDEX partial_amount ON items(amount DESC) WHERE amount>0; CREATE TRIGGER items_update AFTER UPDATE OF note ON items BEGIN INSERT INTO audit VALUES(new.note); END; INSERT INTO items(id,note,amount,payload,parent_id) VALUES(1,'hello',9223372036854775807,x'00ff',1),(100,'deleted',1,x'00',NULL); DELETE FROM items WHERE id=100; CREATE TABLE codes(code TEXT NOT NULL,region TEXT NOT NULL,note TEXT); INSERT INTO codes(rowid,code,region,note) VALUES(81,'a','x','001'),(99,'a','y','002'); CREATE TABLE ordinary(value INTEGER NOT NULL,detail TEXT); INSERT INTO ordinary(rowid,value,detail) VALUES(41,7,'keep');")
db.close()
const manager=new SessionManager(undefined,resolve('dist-electron/sqlite-worker.cjs'))
try{
 const session=await manager.connect({...newConnectionConfig('sqlite'),name:'Rebuild fixture',filePath:path})
 const execute=(op:DatabaseOperation)=>manager.execute(session.id,op)
 const load=async(entity:string)=>(await execute({action:'mysql.tableDesign',database:'main',entity})).tableDesign!
 const apply=(baseline:TableDesignSnapshot,changes:TableChange[])=>execute({action:'mysql.alterTable',database:'main',entity:baseline.entity,baseline,changes,confirmed:true})
 await manager.setWriteAccess(session.id,true)
 const before=await load('items')
 assert(before.sqliteRebuild?.available,JSON.stringify(before.sqliteRebuild));assert(before.columns.find(c=>c.name==='note')?.draft)
 assert(before.sqliteRebuild?.autoIncrement==='id')
 const note=before.columns.find(c=>c.name==='note')!.draft!
 const changes:TableChange[]=[
  {kind:'modify-column',name:'note',column:{...note,defaultValue:'new default'}},
  {kind:'move-column',name:'payload',after:'id'},
  {kind:'add-check',check:{name:'nonnegative',column:'amount',operator:'>=',valueType:'number',value:'0'}},
  {kind:'sqlite-options',strict:true}
 ]
 const preview=compileDesignChanges(before,changes)
 assert(preview.some(x=>x.startsWith('INSERT INTO')));assert(preview.some(x=>x.includes('partial_amount')))
 await apply(before,changes)
 const after=await load('items')
 assert.deepEqual(after.columns.map(c=>c.name),['id','payload','note','amount','parent_id'])
 assert.equal(after.options.strict,'true');assert(after.indexes.some(i=>i.name==='partial_amount'));assert(after.constraints.some(c=>c.name==='items_update'));assert(after.constraints.some(c=>c.name==='fk_parent'));assert(after.constraints.some(c=>c.name==='nonnegative'));assert.match(after.definition,/CHECK\(amount>=0\)/)
 const verify=new DatabaseSync(path)
 try{
  const stmt=verify.prepare('SELECT rowid,id,note,amount,payload,parent_id FROM items');stmt.setReadBigInts(true)
  const original=stmt.get()!
  assert.equal(original.id,1n);assert.equal(original.note,'hello');assert.equal(original.amount,9223372036854775807n);assert.equal(Buffer.from(original.payload as Uint8Array).toString('hex'),'00ff')
  assert.equal(verify.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get('items')?.seq,100)
  verify.exec("INSERT INTO items(amount,parent_id) VALUES(0,1); UPDATE items SET note='changed' WHERE id=1")
  assert.equal(verify.prepare('SELECT id,note FROM items WHERE id>1').get()?.id,101)
  assert.equal(verify.prepare('SELECT note FROM items WHERE id=101').get()?.note,'new default')
  assert.equal(verify.prepare('SELECT note FROM audit').get()?.note,'changed')
  assert.throws(()=>verify.exec("INSERT INTO items(amount) VALUES(-1)"))
  assert.throws(()=>verify.exec("INSERT INTO items(amount,parent_id) VALUES(1,999)"))
 }finally{verify.close()}
 await assert.rejects(apply(before,changes),/结构已变化/)
 // A table with incoming FK must not be dropped by the rebuild engine.
 const parent=await load('parent');assert.equal(parent.sqliteRebuild?.available,false)
 assert.throws(()=>compileDesignChanges(parent,[{kind:'sqlite-options',strict:true}]),/引用此表的外键/)
 const withForeign=await load('items')
 await apply(withForeign,[{kind:'drop-foreign',name:'fk_parent'}])
 const withoutForeign=await load('items')
 assert(!withoutForeign.constraints.some(c=>c.name==='fk_parent'))
 await apply(withoutForeign,[{kind:'add-foreign',foreign:{name:'fk_parent',columns:['parent_id'],parent:'parent',parentColumns:['id'],onDelete:'RESTRICT',onUpdate:'CASCADE'}}])
 const restoredForeign=await load('items')
 assert(restoredForeign.constraints.some(c=>c.name==='fk_parent'))
 assert(restoredForeign.constraints.some(c=>c.name==='items_update'))
 assert(restoredForeign.indexes.some(c=>c.name==='partial_amount'))
 const codes=await load('codes')
 const keys:TableChange[]=[{kind:'set-primary',columns:['region','code']},{kind:'move-column',name:'region',after:null}]
 await apply(codes,keys)
 const keyed=await load('codes');assert.deepEqual(keyed.primaryKeys,['region','code'])
 assert.deepEqual(keyed.columns.map(c=>c.name),['region','code','note'])
 const noteDraft=keyed.columns.find(c=>c.name==='note')?.draft!
 await assert.rejects(apply(keyed,[{kind:'modify-column',name:'note',column:{...noteDraft,type:'INTEGER',parameters:''}}]),/重建会改变原始数据/)
 assert.equal((await load('codes')).revision,keyed.revision)
 const badCheck:TableChange[]=[{kind:'add-check',check:{name:'impossible',column:'code',operator:'=',valueType:'text',value:'never'}}]
 await assert.rejects(apply(keyed,badCheck))
 const check=new DatabaseSync(path,{readOnly:true})
 try{
  assert.deepEqual(check.prepare('SELECT rowid,code,region,note FROM codes ORDER BY rowid').all().map(r=>({...r})),[{rowid:81,code:'a',region:'x',note:'001'},{rowid:99,code:'a',region:'y',note:'002'}])
  assert.equal(check.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'dbex_rebuild_%'").get()?.n,0)
  assert.equal(check.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok')
 }finally{check.close()}
 // Integer primary key conversion must not silently regenerate rowids.
 const ordinary=await load('ordinary')
 await assert.rejects(apply(ordinary,[{kind:'set-primary',columns:['value']}]),/重建会改变原始数据/)
 console.log('SQLite rebuild: exact 64-bit/BLOB, native indexes, FK and CHECK, owned trigger, strict table, sequence, column order, composite primary key, rowid guard and full rollback passed')
}finally{await manager.closeAll();await rm(folder,{recursive:true,force:true})}

import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {newProgramDraft,programBody,programKinds,programPlan,splitNativeProgram,type ProgramSnapshot} from '../src/shared/program-design'
import {executeSqliteProgram} from '../src/main/operations/program-design'
const write={writable:true,confirmed:true},read={writable:false,confirmed:false}
test('program designers expose real engine capabilities and scoped SQL',()=>{
 assert.deepEqual(programKinds('mysql'),['view','trigger','function','procedure'])
 assert.deepEqual(programKinds('sqlite'),['view','trigger'])
 assert.deepEqual(programKinds('clickhouse'),['view','function'])
 assert.deepEqual(programKinds('mongodb'),[])
 const routine={...newProgramDraft('mysql','function'),name:'plus_one',body:'RETURN x + 1'}
 assert.match(programPlan('mysql','app',routine).statements[0]!,/^CREATE FUNCTION `app`\.`plus_one`/)
 assert.match(programPlan('mysql','app',routine).statements[0]!,/SQL SECURITY INVOKER/)
 assert.throws(()=>programPlan('sqlite','main',routine),/不支持/)
 assert.throws(()=>programPlan('mysql','mysql',routine),/系统数据库/)
 assert.throws(()=>programPlan('mysql','app',{...routine,returns:'INT); DROP TABLE users; --'}),/参数类型/)
})
test('SQL body boundaries reject statement escape and accept compound blocks',()=>{
 assert.equal(programBody('mysql','procedure','BEGIN\nIF 1=1 THEN SELECT CASE WHEN 1=1 THEN 2 ELSE 3 END; ELSE SELECT 0; END IF;\nEND'),'BEGIN\nIF 1=1 THEN SELECT CASE WHEN 1=1 THEN 2 ELSE 3 END; ELSE SELECT 0; END IF;\nEND')
 assert.equal(programBody('sqlite','trigger',"INSERT INTO audit VALUES(CASE WHEN NEW.id>0 THEN 'yes' ELSE 'no' END);"),"INSERT INTO audit VALUES(CASE WHEN NEW.id>0 THEN 'yes' ELSE 'no' END);")
 for(const sql of ['BEGIN SELECT 1; END; DROP TABLE users; BEGIN SELECT 2; END','BEGIN SELECT 1; END; SELECT 2','SELECT 1; SELECT 2','DELIMITER $$\nBEGIN SELECT 1; END','BEGIN /*!50000 END */ SELECT 1; END'])assert.throws(()=>programBody('mysql','procedure',sql))
 for(const sql of ['SELECT 1; END; DROP TABLE users; BEGIN SELECT 2;','END; SELECT 1;','PRAGMA writable_schema=ON;','SELECT 1; ATTACH DATABASE x AS x;'])assert.throws(()=>programBody('sqlite','trigger',sql))
 assert.throws(()=>programBody('mysql','view','SELECT 1; DROP TABLE users'))
 assert.throws(()=>programBody('clickhouse','function','x; DROP FUNCTION x'))
})
test('existing native header preserves definer, signature, security and view options',()=>{
 const definition='CREATE DEFINER=`owner`@`localhost` FUNCTION `f`(x decimal(20,8)) RETURNS decimal(20,8)\n    DETERMINISTIC\n    SQL SECURITY DEFINER\nRETURN x + 1'
 const parts=splitNativeProgram('mysql','app','function','f',definition,'RETURN x + 1')
 const snapshot:ProgramSnapshot={engine:'mysql',database:'app',kind:'function',name:'f',definition,body:'RETURN x + 1',...parts,context:{},revision:'test',editable:true,droppable:true}
 const plan=programPlan('mysql','app',{...newProgramDraft('mysql','function'),name:'f',body:'RETURN x + 2'},snapshot)
 assert.equal(plan.statements[0],'DROP FUNCTION `app`.`f`')
 assert.match(plan.statements[1]!,/DEFINER=`owner`@`localhost` FUNCTION `app`\.`f`\(x decimal\(20,8\)\)/)
 assert.match(plan.statements[1]!,/SQL SECURITY DEFINER\nRETURN x \+ 2$/)
 assert.equal(plan.replacement,true)
})
test('SQLite view edits preserve data, guard stale snapshots and roll back invalid definitions',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO items VALUES(1,\'original\')')
 try{
  const draft={...newProgramDraft('sqlite','view'),name:'visible_items',body:'SELECT id,name FROM items'}
  assert.throws(()=>executeSqliteProgram(db,{action:'program.save',database:'main',draft},read),/READ_ONLY/)
  executeSqliteProgram(db,{action:'program.save',database:'main',draft},write)
  const baseline=executeSqliteProgram(db,{action:'program.load',database:'main',entity:draft.name,kind:'view'},read).programDesign!
  assert(baseline.editable);assert.match(baseline.definition,/CREATE VIEW/)
  assert.throws(()=>executeSqliteProgram(db,{action:'program.save',database:'main',draft:{...draft,body:'SELECT missing FROM items'},baseline},write))
  assert.equal(db.prepare('SELECT name FROM visible_items').get()!.name,'original')
  executeSqliteProgram(db,{action:'program.save',database:'main',draft:{...draft,body:'SELECT id,upper(name) AS name FROM items'},baseline},write)
  assert.equal(db.prepare('SELECT name FROM visible_items').get()!.name,'ORIGINAL')
  assert.throws(()=>executeSqliteProgram(db,{action:'program.save',database:'main',draft,baseline},write),/已变化/)
  assert.equal(db.prepare('SELECT name FROM items').get()!.name,'original')
  assert.throws(()=>executeSqliteProgram(db,{action:'program.drop',database:'main',entity:draft.name,kind:'view',baseline},write),/已变化/)
 }finally{db.close()}
})
test('SQLite replacement retains view-owned triggers and rejects dependent column loss',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,name TEXT); CREATE VIEW visible_items AS SELECT id,name FROM items; CREATE TRIGGER view_insert INSTEAD OF INSERT ON visible_items BEGIN INSERT INTO items VALUES(NEW.id,NEW.name); END; CREATE VIEW dependent AS SELECT name FROM visible_items')
 try{
  const baseline=executeSqliteProgram(db,{action:'program.load',database:'main',entity:'visible_items',kind:'view'},read).programDesign!
  assert.equal(baseline.dependentTriggers?.length,1)
  const draft={...newProgramDraft('sqlite','view'),name:'visible_items',body:'SELECT id,name FROM items WHERE id>0'}
  executeSqliteProgram(db,{action:'program.save',database:'main',draft,baseline},write)
  db.exec("INSERT INTO visible_items VALUES(2,'retained')")
  assert.equal(db.prepare('SELECT name FROM dependent').get()!.name,'retained')
  const next=executeSqliteProgram(db,{action:'program.load',database:'main',entity:'visible_items',kind:'view'},read).programDesign!
  assert.throws(()=>executeSqliteProgram(db,{action:'program.save',database:'main',draft:{...draft,body:'SELECT id FROM items'},baseline:next},write),/列名/)
  assert.throws(()=>executeSqliteProgram(db,{action:'program.drop',database:'main',entity:'visible_items',kind:'view',baseline:next},write),/仍依赖/)
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='trigger' AND name='view_insert'").get()!.n,1)
  db.exec('CREATE TEMP TRIGGER temporary_insert INSTEAD OF INSERT ON main.visible_items BEGIN SELECT 1; END')
  const temporary=executeSqliteProgram(db,{action:'program.load',database:'main',entity:'visible_items',kind:'view'},read).programDesign!
  assert.equal(temporary.editable,false);assert.equal(temporary.droppable,false)
  assert.match(temporary.reason!,/临时视图或触发器/)
  assert.throws(()=>executeSqliteProgram(db,{action:'program.save',database:'main',draft,baseline:temporary},write),/受保护/)
  assert.equal(db.prepare("SELECT count(*) AS n FROM temp.sqlite_schema WHERE type='trigger'").get()!.n,1)
 }finally{db.close()}
})
test('SQLite trigger create, load, body edit and drop use real native execution',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE items(id INTEGER);CREATE TABLE audit(value TEXT)')
 try{
  const draft={...newProgramDraft('sqlite','trigger'),name:'item_audit',table:'items',body:"INSERT INTO audit VALUES('first');"}
  executeSqliteProgram(db,{action:'program.save',database:'main',draft},write)
  db.exec('INSERT INTO items VALUES(1)')
  assert.equal(db.prepare('SELECT value FROM audit').get()!.value,'first')
  const baseline=executeSqliteProgram(db,{action:'program.load',database:'main',entity:draft.name,kind:'trigger'},read).programDesign!
  assert(baseline.editable)
  executeSqliteProgram(db,{action:'program.save',database:'main',draft:{...draft,body:"INSERT INTO audit VALUES(CASE WHEN NEW.id>1 THEN 'second' ELSE 'small' END);"},baseline},write)
  db.exec('INSERT INTO items VALUES(2)')
  assert.deepEqual(db.prepare('SELECT value FROM audit ORDER BY rowid').all().map(r=>r.value),['first','second'])
  const fresh=executeSqliteProgram(db,{action:'program.load',database:'main',entity:draft.name,kind:'trigger'},read).programDesign!
  executeSqliteProgram(db,{action:'program.drop',database:'main',entity:draft.name,kind:'trigger',baseline:fresh},write)
  db.exec('INSERT INTO items VALUES(3)');assert.equal(db.prepare('SELECT count(*) AS n FROM audit').get()!.n,2)
 }finally{db.close()}
})

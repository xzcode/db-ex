import {executeSqliteProgram} from './program-design'
import {sqliteRebuildInfo,compileSqliteRebuild,needsSqliteRebuild} from '../../shared/sqlite-rebuild'
import {createDesignStatements,designError,type ExistingColumn,type ExistingConstraint} from '../../shared/object-design'
import {sealDesign,verifyDesign} from './design-snapshot'
import { DatabaseSync, backup, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'
import { realpathSync, statSync } from 'node:fs'
import type { ExplorerNode, MysqlOperation, OperationResult, SqlRow, SqlValue } from '../../shared/types'
import { compileMysqlFilter } from '../../shared/browse-filter'
import { metrics, metric } from '../../shared/object-inspection'
import { boundedText, checkAborted, displayCell, emptyResult, MAX_BYTES, page, requireWrite, resourceName, sqlRow, type OperationContext } from './common'
import { inspectSqliteSql } from './sqlite-policy'

const quote=(name:string)=>'"'+resourceName(name).replaceAll('"','""')+'"'
const target=(database:string,entity:string)=>{if(database!=='main')throw new Error('INVALID_OPERATION: 不支持的操作');return 'main.'+quote(entity)}
const bind=(v:SqlValue):SQLInputValue=>typeof v==='boolean'?BigInt(Number(v)):typeof v==='number'&&Number.isSafeInteger(v)?BigInt(v):v
const storageType=(v:SQLOutputValue)=>v===null?'NULL':typeof v==='bigint'?'INTEGER':typeof v==='number'?'REAL':typeof v==='string'?'TEXT':'BLOB'
type Field={name:string;type:string;notnull:bigint;pk:bigint;hidden:bigint;dflt_value:SQLOutputValue}
export class SqliteOperations {
  private db:DatabaseSync
  private readonly path:string
  private readonly identity:{dev:number;ino:number}
  private writeHandle=false
  private transaction=false
  constructor(path:string) {
    this.path=realpathSync(path)
    const stat=statSync(this.path)
    if(!stat.isFile())throw new Error('INVALID_CONNECTION: SQLite')
    this.identity={dev:stat.dev,ino:stat.ino}
    this.db=this.open(true)
    try{this.db.prepare('SELECT name FROM main.sqlite_schema LIMIT 1').get()}catch(error){this.db.close();throw error}
  }
  private open(readOnly:boolean) {
    const stat=statSync(this.path)
    if(!stat.isFile()||stat.dev!==this.identity.dev||stat.ino!==this.identity.ino)throw new Error('CONNECTION_FAILED: SQLite')
    const db=new DatabaseSync(this.path,{readOnly,enableForeignKeyConstraints:true,allowExtension:false,enableDoubleQuotedStringLiterals:false})
    try{db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; PRAGMA query_only=ON');return db}catch(error){db.close();throw error}
  }
  private writable(){
    if(this.writeHandle)return
    const next=this.open(false);this.db.close();this.db=next;this.writeHandle=true
  }
  get transactionActive(){return this.transaction}
  close(){this.db.close();this.transaction=false}
  async backupTo(path:string){if(this.transaction)throw new Error('SESSION_BUSY: 请等待当前操作完成或取消');await backup(this.db,path)}
  private statement(sql:string){const stmt=this.db.prepare(sql);stmt.setReadBigInts(true);return stmt}
  private fields(database:string,entity:string):Field[]{
    target(database,entity)
    return this.statement('SELECT name,type,"notnull",pk,hidden,dflt_value FROM pragma_table_xinfo(?, ?) ORDER BY cid LIMIT 501').all(entity,database) as unknown as Field[]
  }
  private keys(fields:Field[]){return fields.filter(f=>f.pk>0n).sort((a,b)=>Number(a.pk-b.pk)).map(f=>f.name)}
  private object(database:string,entity:string){
    target(database,entity)
    const row=this.statement("SELECT type,sql FROM main.sqlite_schema WHERE name=? AND type IN ('table','view')").get(entity)
    if(!row)throw new Error('INVALID_INPUT: 表或视图不存在')
    return row
  }
  children():ExplorerNode[]{
    return this.statement("SELECT name,type FROM main.sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name LIMIT 500").all().map(row=>({id:JSON.stringify(['sqlite','main',row.name]),label:String(row.name),entity:String(row.name),database:'main',kind:row.type==='view'?'view':'table',readOnly:row.type==='view'}))
  }
  private result(sql:string,args:SQLInputValue[],limit:number,offset=0):OperationResult {
    const stmt=this.statement(sql),columns=stmt.columns().map(c=>c.name)
    if(new Set(columns).size!==columns.length)throw new Error('INVALID_INPUT: SQL 查询请为重复字段设置别名')
    const rows:Record<string,string>[]=[],rawRows:SqlRow[]=[],sqliteTypes:string[][]=[],nullCells:number[][]=[],binaryCells:Record<string,string>[]=[]
    let bytes=0,exact=true,more=false,reason:OperationResult['truncationReason']
    for(const row of stmt.iterate(...args)){
      if(rows.length>=limit){more=true;reason='page';break}
      const display:Record<string,string>=Object.create(null),raw:SqlRow=Object.create(null),types:string[]=[],nulls:number[]=[],binary:Record<string,string>=Object.create(null)
      let rowExact=true
      for(const [i,col] of columns.entries()){
        const value=row[col]??null
        display[col]=displayCell(value instanceof Uint8Array?Buffer.from(value):value)
        types.push(storageType(value));if(value===null)nulls.push(i)
        if(typeof value==='bigint'){if(value<=BigInt(Number.MAX_SAFE_INTEGER)&&value>=BigInt(Number.MIN_SAFE_INTEGER))raw[col]=Number(value);else rowExact=false}
        else if(value instanceof Uint8Array){rowExact=false;if(value.byteLength<=512*1024)binary[col]=Buffer.from(value).toString('base64')}
        else if(typeof value==='number'&&!Number.isFinite(value))rowExact=false
        else if(typeof value==='string'&&Buffer.byteLength(value)>512*1024)rowExact=false
        else raw[col]=value
      }
      const size=Buffer.byteLength(JSON.stringify(display))+Buffer.byteLength(JSON.stringify(raw))+Buffer.byteLength(JSON.stringify(binary))
      if(bytes+size>MAX_BYTES){more=true;reason=size>MAX_BYTES?'document':'bytes';break}
      bytes+=size;rows.push(display);rawRows.push(raw);binaryCells.push(binary);sqliteTypes.push(types);nullCells.push(nulls);exact=exact&&rowExact
    }
    return {columns,rows,rawRows:exact?rawRows:undefined,...(binaryCells.some(row=>Object.keys(row).length)?{binaryCells}:{}),sqliteTypes,nullCells,nextOffset:more&&rows.length&&reason!=='document'?offset+rows.length:undefined,truncated:more,truncationReason:reason}
  }
  private atomic<T>(fn:()=>T):T{
    this.db.exec('SAVEPOINT dbex_row')
    try{const result=fn();this.db.exec('RELEASE dbex_row');return result}
    catch(error){this.db.exec('ROLLBACK TO dbex_row; RELEASE dbex_row');throw error}
  }
  private writableFields(database:string,entity:string){
    if(this.object(database,entity).type!=='table')throw new Error('READ_ONLY: 只读对象')
    const fields=this.fields(database,entity)
    if(fields.length>500)throw new Error('LIMIT_EXCEEDED: 表字段过多，不能安全编辑')
    return fields
  }
  private insert(database:string,entity:string,values:unknown,fields:Field[]){
    const row=sqlRow(values,'新增记录'),names=Object.keys(row)
    if(!names.length)throw new Error('INVALID_INPUT: 新增记录至少需要一个字段')
    for(const name of names)if(!fields.some(f=>f.name===name&&f.hidden===0n))throw new Error('INVALID_INPUT: 数据包含不属于该表的字段')
    const result=this.statement('INSERT INTO '+target(database,entity)+' ('+names.map(quote).join(',')+') VALUES ('+names.map(()=>'?').join(',')+')').run(...names.map(n=>bind(row[n]!)))
    return Number(result.changes)
  }
  private change(op:Extract<MysqlOperation,{action:'mysql.update'|'mysql.delete'}>,knownFields?:Field[]):OperationResult{
    const fields=knownFields||this.writableFields(op.database,op.entity),keys=this.keys(fields),original=sqlRow(op.original,'原始记录'),key=sqlRow(op.key,'主键')
    if(!keys.length||keys.some(k=>key[k]===null||key[k]===undefined||key[k]!==original[k])||Object.keys(key).length!==keys.length)throw new Error('NO_PRIMARY_KEY: 该表没有主键，不能安全进行单行修改或删除')
    const names=fields.filter(f=>f.hidden!==1n).map(f=>f.name)
    if(names.some(n=>!Object.hasOwn(original,n))||Object.keys(original).some(n=>!names.includes(n)))throw new Error('INCOMPLETE_ROW: 编辑前请获取包含全部字段的原始记录')
    const where=names.map(n=>quote(n)+' COLLATE BINARY IS ?').join(' AND ')
    const params=names.map(n=>bind(original[n]!))
    const changes=op.action==='mysql.update'?sqlRow(op.changes,'修改记录'):undefined
    const changed=changes?Object.keys(changes):[]
    if(changes&&changed.some(n=>!fields.some(f=>f.name===n&&f.hidden===0n)))throw new Error('INVALID_INPUT: 数据包含不属于该表的字段')
    if(changes&&!changed.length)return emptyResult('语句已执行',0)
    const n=this.atomic(()=>{
      const stmt=changes?'UPDATE '+target(op.database,op.entity)+' SET '+changed.map(n=>quote(n)+'=?').join(',')+' WHERE '+where:'DELETE FROM '+target(op.database,op.entity)+' WHERE '+where
      const res=this.statement(stmt).run(...(changes?changed.map(n=>bind(changes[n]!)):[]),...params)
      if(res.changes!==1n&&res.changes!==1)throw new Error('ROW_CONFLICT: 原始记录已变化，请刷新后重试')
      return 1
    })
    return {...emptyResult('语句已执行',n),transaction:this.transaction}
  }
  private rebuildBlock(entity:string){
    // Keep FK enforcement ON. Never drop a parent table when an incoming
    // FK could cascade into another table during the transactional swap.
    for(const table of this.statement("SELECT name FROM main.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").iterate()){
      const incoming=this.statement('SELECT "table" AS parent FROM pragma_foreign_key_list(?)').all(String(table.name))
      if(incoming.some(r=>String(r.parent).toLowerCase()===entity.toLowerCase()))return 'SQLite 存在引用此表的外键，需要专用迁移'
    }
    // External views/triggers are not silently invalidated or rewritten.
    // Conservative lexical matching also treats ambiguous literals as
    // possible dependencies; unrelated definitions remain untouched.
    const name=entity.toLowerCase()
    for(const row of this.statement("SELECT type,tbl_name,sql FROM main.sqlite_schema WHERE type IN ('view','trigger') AND tbl_name<>?").iterate(entity)){
      const sql=String(row.sql||'').toLowerCase()
      const tokens=sql.match(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\x60(?:[^\x60]|\x60\x60)*\x60|\[[^\]]*\]|[A-Za-z_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/g)||[]
      if(tokens.some(token=>{const first=token[0]!;return (first==='"'||first==="'"||first.charCodeAt(0)===96?token.slice(1,-1).replaceAll(first+first,first):first==='['?token.slice(1,-1):token)===name}))return 'SQLite 存在依赖视图或外部触发器，需要专用迁移'
    }
    return undefined
  }
  private executeRebuild(actual:NonNullable<OperationResult['tableDesign']>,changes:import('../../shared/object-design').TableChange[]){
    const plan=compileSqliteRebuild(actual,changes)
    const seq=plan.preserveSequence?this.statement('SELECT seq FROM main.sqlite_sequence WHERE name=?').all(actual.entity):[]
    if(seq.length>1||seq.some(r=>typeof r.seq!=='bigint'||r.seq<0n))throw designError('SQLite 自增序列异常')
    for(const sql of plan.prepare)this.db.exec(sql)
    for(const sql of plan.checks)if(Number(this.statement(sql).get()?.mismatch??0)!==0)throw designError('SQLite 重建会改变原始数据或 rowid，已回滚')
    for(const sql of plan.finish)this.db.exec(sql)
    if(seq.length){
      const current=this.statement('SELECT seq FROM main.sqlite_sequence WHERE name=?').all(actual.entity)
      if(current.length>1||current.some(r=>typeof r.seq!=='bigint'||r.seq<0n))throw designError('SQLite 自增序列异常')
      const old=seq[0]!.seq as bigint
      if(!current.length)this.statement('INSERT INTO main.sqlite_sequence(name,seq) VALUES(?,?)').run(actual.entity,old)
      else if((current[0]!.seq as bigint)<old)this.statement('UPDATE main.sqlite_sequence SET seq=? WHERE name=?').run(old,actual.entity)
    }
    if(this.statement('SELECT 1 FROM pragma_foreign_key_check(?) LIMIT 1').get(actual.entity))throw designError('SQLite 外键校验失败，已回滚')
  }
  private tableDesign(database:string,entity:string){
    const row=this.object(database,entity),fields=this.fields(database,entity)
    const tableInfo=this.statement('SELECT type,wr,strict FROM pragma_table_list WHERE schema=? AND name=?').get(database,entity)
    const metadata=this.statement("SELECT name,type,sql FROM main.sqlite_schema WHERE tbl_name=? AND type IN ('index','trigger') ORDER BY type,name LIMIT 501").all(entity)
    const indexRows=this.statement('SELECT name,"unique" AS unique_index,origin,partial FROM pragma_index_list(?,?) ORDER BY name LIMIT 501').all(entity,database)
    const foreign=this.statement('SELECT id,seq,"table","from","to",on_update,on_delete FROM pragma_foreign_key_list(?) ORDER BY id,seq LIMIT 501').all(entity)
    if(fields.length>500||metadata.length>500||indexRows.length>500||foreign.length>500||typeof row.sql!=='string')throw designError('无法完整读取对象结构')
    const indexes=indexRows.map(r=>{
      const names=this.statement('SELECT name,desc FROM pragma_index_xinfo(?,?) WHERE "key"=1 ORDER BY seqno LIMIT 501').all(String(r.name),database)
      if(names.length>500)throw designError('无法完整读取对象结构')
      return {name:String(r.name),definition:String(metadata.find(m=>m.name===r.name)?.sql||((r.origin==='pk'?'PRIMARY KEY':r.unique_index?'UNIQUE':'INDEX')+' ('+names.map(n=>String(n.name)).join(', ')+')')),primary:r.origin==='pk',columns:names.filter(n=>typeof n.name==='string').map(n=>String(n.name)),droppable:r.origin==='c'}
    })
    const constraints:ExistingConstraint[]=metadata.filter(m=>m.type==='trigger').map(m=>({name:String(m.name),kind:'trigger',definition:String(m.sql||'')}))
    for(const id of [...new Set(foreign.map(r=>String(r.id)))]){
      const f=foreign.filter(r=>String(r.id)===id)
      constraints.push({name:'FK '+id,kind:'foreign',definition:f.map(r=>String(r.from)+' → '+String(r.table)+'.'+String(r.to)).join(', ')})
    }
    const columns:ExistingColumn[]=fields.map(f=>({name:f.name,type:f.type,nullable:!f.notnull,key:f.pk>0n,defaultExpression:f.dflt_value===null?undefined:String(f.dflt_value),extra:f.hidden?'GENERATED/HIDDEN':'',protected:!!f.hidden||foreign.some(r=>r.from===f.name)}))
    const definition=[row.sql,...metadata.map(m=>m.sql).filter(v=>typeof v==='string')].join(';\n\n'),primaryKeys=this.keys(fields)
    const writable=row.type==='table'&&tableInfo?.type==='table'
    const sqliteRebuild=writable?sqliteRebuildInfo({entity,tableSql:row.sql,fields:columns.map((c,i)=>({...c,hidden:!!fields[i]!.hidden})),primary:primaryKeys,indexes:metadata.filter(m=>m.type==='index'&&typeof m.sql==='string').map(m=>({name:String(m.name),sql:String(m.sql)})),triggers:metadata.filter(m=>m.type==='trigger'&&typeof m.sql==='string').map(m=>({name:String(m.name),sql:String(m.sql)})),withoutRowid:tableInfo?.wr===1n,strict:tableInfo?.strict===1n,blocked:this.rebuildBlock(entity),rowidAlias:tableInfo?.wr!==1n&&primaryKeys.length===1&&fields.find(f=>f.name===primaryKeys[0])?.type.toUpperCase()==='INTEGER'&&!indexRows.some(r=>r.origin==='pk')?primaryKeys[0]:undefined}):undefined
    if(sqliteRebuild){
      for(const column of columns)column.draft=sqliteRebuild.columns.find(c=>c.name===column.name)?.draft
      const parsed=sqliteRebuild.constraints.filter(c=>c.kind!=='primary')
      for(const c of parsed)constraints.push({name:c.name,kind:c.kind==='foreign'?'foreign':c.kind==='check'?'check':'other',definition:c.sql,droppable:sqliteRebuild.available&&['foreign','check'].includes(c.kind)})
      // Retain PRAGMA metadata as a separate non-editable item only when
      // inline foreign constraints are not represented by table clauses.
      if(parsed.filter(c=>c.kind==='foreign').length===new Set(foreign.map(f=>String(f.id))).size){
        for(let i=constraints.length-1;i>=0;i--)if(constraints[i]!.kind==='foreign'&&!constraints[i]!.droppable&&constraints[i]!.name.startsWith('FK '))constraints.splice(i,1)
      }
    }
    return sealDesign({kind:'sqlite',database,entity,engine:'SQLite',definition,columns,indexes,constraints,options:{strict:String(tableInfo?.strict===1n),withoutRowid:String(tableInfo?.wr===1n),schemaVersion:String(this.statement('PRAGMA main.schema_version').get()?.schema_version)},writable,primaryKeys,sqliteRebuild})
  }
  execute(op:MysqlOperation,ctx:OperationContext):OperationResult{
    checkAborted(ctx.signal)
    const policy=op.action==='mysql.query'?inspectSqliteSql(op.sql):undefined
    const writing=policy?.mode==='write'||['program.save','program.drop','mysql.alterTable','mysql.createTable','mysql.begin','mysql.commit','mysql.insert','mysql.update','mysql.updateBatch','mysql.delete','mysql.import'].includes(op.action)
    if(writing){requireWrite(ctx);this.writable();this.db.exec('PRAGMA query_only=OFF')}
    try{
      switch(op.action){
        case 'program.list':case 'program.load':case 'program.save':case 'program.drop':return executeSqliteProgram(this.db,op,ctx,this.transaction)
        case 'mysql.tableDesign':return {...emptyResult(''),tableDesign:this.tableDesign(op.database,op.entity)}
        case 'mysql.alterTable':{
          if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
          this.db.exec('BEGIN IMMEDIATE')
          try{
           const actual=this.tableDesign(op.database,op.entity)
           const statements=verifyDesign(actual,op.baseline,op.changes)
           if(needsSqliteRebuild(op.changes))this.executeRebuild(actual,op.changes)
           else for(const statement of statements)this.db.exec(statement)
           this.db.exec('COMMIT');return emptyResult('表结构已保存')
          }catch(error){this.db.exec('ROLLBACK');throw error}
        }
        case 'mysql.createTable':{
          if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
          this.atomic(()=>{for(const sql of createDesignStatements('sqlite',op.database,op.definition))this.db.exec(sql)})
          return emptyResult('表已创建')
        }
        case 'mysql.query':{
          if(op.database&&op.database!=='main')throw new Error('INVALID_OPERATION: 不支持的操作')
          const args=op.parameters??[]
          if(!Array.isArray(args)||args.length>1000)throw new Error('INVALID_INPUT: SQL 参数必须是最多 1000 项的数组')
          const params=args.map(v=>bind(sqlRow({v},'SQL').v!))
          if(policy!.mode==='write'){const r=this.statement(policy!.sql).run(...params);return {...emptyResult('语句已执行',Number(r.changes)),transaction:this.transaction}}
          const {limit,offset}=page(op)
          if(/^EXPLAIN\b/i.test(policy!.sql))return {...this.result(policy!.sql,params,limit),queryReadOnly:true,nextOffset:undefined}
          return {...this.result('SELECT * FROM ('+policy!.sql+'\n) AS dbex_result LIMIT '+(limit+1)+' OFFSET '+offset,params,limit,offset),queryReadOnly:true}
        }
        case 'mysql.browse':{
          target(op.database,op.entity)
          const {limit,offset}=page(op),compiled=compileMysqlFilter(op.database,op.entity,op.filter,'sqlite')
          if(op.countOnly){const row=this.statement(compiled.countSql).get(...compiled.parameters.map(bind));const n=String(row?.total??0);return {columns:[],rows:[],totalRows:n,countLimited:BigInt(n)>=1000001n}}
          return this.result(compiled.sql+' LIMIT '+(limit+1)+' OFFSET '+offset,compiled.parameters.map(bind),limit,offset)
        }
        case 'mysql.structure':{
          const fields=this.fields(op.database,op.entity)
          const indexes=this.statement('SELECT name,"unique" AS unique_index FROM pragma_index_list(?,?) ORDER BY seq LIMIT 501').all(op.entity,op.database)
          const indexFields=new Map<string,string[]>()
          for(const index of indexes.slice(0,500)){
            const indexName=String(index.name)
            for(const column of this.statement('SELECT name FROM pragma_index_xinfo(?,?) WHERE "key"=1 LIMIT 501').all(indexName,op.database)){
              if(typeof column.name!=='string')continue
              const list=indexFields.get(column.name)||[];list.push(indexName+(index.unique_index?' (unique)':''));indexFields.set(column.name,list)
            }
          }
          return {columns:['name','type','nullable','key','extra','default','indexes'],rows:fields.slice(0,500).map(f=>({name:f.name,type:f.type,nullable:f.notnull?'NO':'YES',key:f.pk?'PRI':'',extra:f.hidden?'GENERATED/HIDDEN':'',default:displayCell(f.dflt_value),indexes:displayCell((indexFields.get(f.name)||[]).join(', '))})),primaryKeys:this.keys(fields),objectCapabilities:(()=>{const row=this.statement('SELECT type FROM pragma_table_list WHERE schema=? AND name=?').get(op.database,op.entity);const table=row?.type==='table',key=this.keys(fields).length>0;return {insert:table,update:table&&key,delete:table&&key,import:table,transactional:table}})(),truncated:fields.length>500||indexes.length>500}
        }
        case 'mysql.inspect':{
          const row=this.object(op.database,op.entity),fields=this.fields(op.database,op.entity)
          const indexes=this.statement("SELECT name,sql FROM main.sqlite_schema WHERE tbl_name=? AND type='index' ORDER BY name LIMIT 501").all(op.entity)
          const definition=[row.sql,...indexes.slice(0,500).map(i=>i.sql)].filter(v=>typeof v==='string').map(v=>String(v).trimEnd().replace(/;$/,'')+';').join('\n\n')
          return {columns:[],rows:[],inspection:{kind:row.type==='view'?'view':'table',metrics:metrics(metric('字段数',fields.length),metric('索引数',indexes.length)),definition:Buffer.byteLength(definition)<=MAX_BYTES&&indexes.length<=500?definition:undefined,definitionNote:Buffer.byteLength(definition)>MAX_BYTES||indexes.length>500?'DDL 不可用或超出读取上限。':undefined}}
        }
        case 'mysql.begin':
          if(this.transaction)throw new Error('INVALID_OPERATION: 当前有未提交事务。')
          this.db.exec('BEGIN');this.transaction=true;return {...emptyResult('事务已开始'),transaction:true}
        case 'mysql.commit':
          if(this.transaction)this.db.exec('COMMIT');this.transaction=false;return {...emptyResult('事务已提交'),transaction:false}
        case 'mysql.rollback':
          if(this.transaction)this.db.exec('ROLLBACK');this.transaction=false;return {...emptyResult('事务已回滚'),transaction:false}
        case 'mysql.insert':{
          const n=this.insert(op.database,op.entity,op.values,this.writableFields(op.database,op.entity));return {...emptyResult('语句已执行',n),transaction:this.transaction}
        }
        case 'mysql.import':{
          if(!Array.isArray(op.rows)||!op.rows.length||op.rows.length>500)throw new Error('INVALID_INPUT: 每批导入 1–500 条 EJSON 文档')
          const fields=this.writableFields(op.database,op.entity),n=this.atomic(()=>op.rows.reduce((sum,row)=>sum+this.insert(op.database,op.entity,row,fields),0))
          return {...emptyResult('导入完成',n),transaction:this.transaction}
        }
        case 'mysql.update':case 'mysql.delete':return this.change(op)
        case 'mysql.updateBatch':{
          if(!Array.isArray(op.edits)||!op.edits.length||op.edits.length>500||Buffer.byteLength(JSON.stringify(op.edits))>MAX_BYTES)throw new Error('LIMIT_EXCEEDED: 单批编辑最多 500 行和 2 MiB')
          const fields=this.writableFields(op.database,op.entity),keys=this.keys(fields),seen=new Set<string>()
          if(op.queryResult===true){
            const row=this.statement('SELECT type FROM pragma_table_list WHERE schema=? AND name=?').get(op.database,op.entity)
            if(this.transaction||row?.type!=='table'||/^sqlite_/i.test(op.entity))throw new Error('QUERY_EDIT: 查询结果无法安全编辑')
          }
          const edits=op.edits.map(item=>{
            const key=sqlRow(item.key,'主键'),original=sqlRow(item.original,'原始记录'),changes=sqlRow(item.changes,'修改记录')
            if(!Object.keys(changes).length||Object.keys(changes).some(k=>keys.includes(k)))throw new Error('INVALID_INPUT: 批量编辑不能修改主键')
            const identity=JSON.stringify(keys.map(k=>key[k]))
            if(seen.has(identity))throw new Error('INVALID_INPUT: 重复记录')
            seen.add(identity);return {key,original,changes}
          })
          this.db.exec('SAVEPOINT dbex_grid_batch')
          try{
            for(const item of edits){checkAborted(ctx.signal);this.change({action:'mysql.update',database:op.database,entity:op.entity,...item,confirmed:true},fields)}
            this.db.exec('RELEASE dbex_grid_batch')
            return {...emptyResult('操作已完成',edits.length),transaction:this.transaction,gridBatch:{total:edits.length,completed:edits.length,atomic:true}}
          }catch(error){this.db.exec('ROLLBACK TO dbex_grid_batch; RELEASE dbex_grid_batch');throw error}
        }
        default:throw new Error('INVALID_OPERATION: 不支持的操作')
      }
    }finally{if(writing)this.db.exec('PRAGMA query_only=ON')}
  }
}

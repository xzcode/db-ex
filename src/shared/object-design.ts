import {databaseEncodingClause,validateDatabaseName,type DatabaseEncoding,type DatabaseCreationOptions} from './database-admin'
import {isMysqlFamily} from './relational-capabilities'
import {createTableSql,designColumnSql,designIdentifier,designLiteral,integerType,newTableColumn,type TableColumnDraft,type TableDraft,type TableKind} from './table-designer'
export type IndexDirection='ASC'|'DESC'
export interface DesignIndex{ name:string;columns:{name:string;direction:IndexDirection}[];unique:boolean;method?:'minmax'|'set'|'bloom_filter';granularity?:number }
export interface DesignForeignKey{name:string;columns:string[];parent:string;parentColumns:string[];onDelete:'RESTRICT'|'CASCADE'|'SET NULL'|'NO ACTION';onUpdate:'RESTRICT'|'CASCADE'|'SET NULL'|'NO ACTION'}
export interface ExistingColumn{name:string;type:string;nullable:boolean;key:boolean;defaultExpression?:string;extra?:string;comment?:string;draft?:TableColumnDraft;collation?:string;protected?:boolean}
export interface ExistingIndex{name:string;definition:string;primary?:boolean;columns?:string[];droppable:boolean}
export interface ExistingConstraint{name:string;definition:string;kind:'foreign'|'check'|'trigger'|'other';droppable?:boolean}
export interface TableDesignSnapshot{kind:TableKind;database:string;entity:string;engine:string;definition:string;columns:ExistingColumn[];indexes:ExistingIndex[];constraints:ExistingConstraint[];options:Record<string,string>;revision:string;writable:boolean}
export type TableChange=
 | {kind:'add-column';column:TableColumnDraft}
 | {kind:'rename-column';name:string;next:string}
 | {kind:'modify-column';name:string;column:TableColumnDraft}
 | {kind:'drop-column';name:string}
 | {kind:'add-index';index:DesignIndex}
 | {kind:'drop-index';name:string}
 | {kind:'add-foreign';foreign:DesignForeignKey}
 | {kind:'drop-foreign';name:string}
 | {kind:'options';encoding?:DatabaseEncoding;engine?:string;comment?:string}
export interface ExtendedTableDraft extends TableDraft{indexes?:DesignIndex[];foreignKeys?:DesignForeignKey[];partitionColumns?:string[]}
export const designError=(message='表结构修改参数无效')=>Error('OBJECT_DESIGN: '+message)
const q=designIdentifier
function checkScope(kind:TableKind,database:string){
 if(isMysqlFamily(kind))validateDatabaseName(kind,database)
 else if(kind==='sqlite'&&database!=='main'||kind==='clickhouse'&&['system','information_schema'].includes(database.toLowerCase()))throw designError('不允许操作此数据库')
}
const distinct=(names:string[])=>new Set(names.map(n=>n.toLowerCase())).size===names.length
function verifyFields(kind:TableKind,fields:unknown,available:Set<string>):string[]{
 if(!Array.isArray(fields)||!fields.length||fields.length>32||fields.some(n=>typeof n!=='string'||!available.has(n))||!distinct(fields))throw designError('索引或约束字段无效')
 return fields.map(n=>q(kind,n))
}
export function indexClause(kind:TableKind,index:DesignIndex,available:Set<string>){
 if(!index||typeof index!=='object'||typeof index.unique!=='boolean'||!Array.isArray(index.columns))throw designError()
 const fields=verifyFields(kind,index.columns.map(v=>v?.name),available),name=q(kind,index.name)
 if(index.columns.some(v=>!['ASC','DESC'].includes(v.direction)))throw designError()
 if(kind==='clickhouse'){
  if(index.unique||fields.length!==1||index.columns[0]?.direction!=='ASC'||!['minmax','set','bloom_filter'].includes(index.method||'')||!Number.isSafeInteger(index.granularity)||index.granularity!<1||index.granularity!>8192)throw designError('ClickHouse 跳数索引定义无效')
  return 'INDEX '+name+' '+fields[0]+' TYPE '+(index.method==='set'?'set(100)':index.method==='bloom_filter'?'bloom_filter(0.01)':'minmax')+' GRANULARITY '+index.granularity
 }
 if(index.method||index.granularity!==undefined)throw designError()
 return (index.unique?'UNIQUE ':'')+(kind==='sqlite'?'INDEX ':'KEY ')+name+' ('+fields.map((f,i)=>f+' '+index.columns[i]!.direction).join(', ')+')'
}
export function foreignClause(kind:TableKind,foreign:DesignForeignKey,available:Set<string>,database?:string){
 if(kind==='clickhouse'||!foreign||typeof foreign!=='object'||!Array.isArray(foreign.parentColumns)||!foreign.parentColumns.length||foreign.parentColumns.length>32||foreign.parentColumns.some(n=>typeof n!=='string')||!distinct(foreign.parentColumns)||!['RESTRICT','CASCADE','SET NULL','NO ACTION'].includes(foreign.onDelete)||!['RESTRICT','CASCADE','SET NULL','NO ACTION'].includes(foreign.onUpdate))throw designError('外键定义无效')
 const fields=verifyFields(kind,foreign.columns,available)
 if(fields.length!==foreign.parentColumns.length)throw designError('外键定义无效')
 return 'CONSTRAINT '+q(kind,foreign.name)+' FOREIGN KEY ('+fields.join(', ')+') REFERENCES '+(isMysqlFamily(kind)&&database?q(kind,database)+'.':'')+q(kind,foreign.parent)+' ('+foreign.parentColumns.map(v=>q(kind,v)).join(', ')+') ON DELETE '+foreign.onDelete+' ON UPDATE '+foreign.onUpdate
}
/** Compile CREATE plus native secondary objects. MySQL/CH use inline index
 * clauses, SQLite emits CREATE INDEX in the same transaction. */
export function createDesignStatements(kind:TableKind,db:string,draft:ExtendedTableDraft,metadata?:DatabaseCreationOptions):string[]{
 let sql=createTableSql(kind,db,draft,metadata)
 const indexes=draft.indexes||[],foreign=draft.foreignKeys||[],fields=new Set(draft.columns.map(c=>c.name))
 if(!Array.isArray(indexes)||indexes.length>500||!Array.isArray(foreign)||foreign.length>200||!distinct(indexes.map(i=>i.name))||!distinct(foreign.map(i=>i.name)))throw designError()
 const inline=[...indexes.filter(()=>kind!=='sqlite').map(i=>indexClause(kind,i,fields)),...foreign.map(f=>foreignClause(kind,f,fields,db))]
 if(inline.length){const suffix=sql.lastIndexOf('\n)');if(suffix<0)throw designError();sql=sql.slice(0,suffix)+',\n  '+inline.join(',\n  ')+sql.slice(suffix)}
 if(draft.partitionColumns?.length){
  if(kind!=='clickhouse')throw designError()
  const fieldsSql=verifyFields(kind,draft.partitionColumns,fields)
  sql+=' PARTITION BY ('+fieldsSql.join(', ')+')'
 }
 return [sql,...(kind==='sqlite'?indexes.map(i=>sqliteIndexSql(db,draft.name,i,fields)):[])]
}
function sqliteIndexSql(db:string,entity:string,i:DesignIndex,fields:Set<string>){
 // SQLite requires the schema qualifier on the index name, not ON table.
 indexClause('sqlite',i,fields)
 return 'CREATE '+(i.unique?'UNIQUE ':'')+'INDEX '+q('sqlite',db)+'.'+q('sqlite',i.name)+' ON '+q('sqlite',entity)+' ('+i.columns.map(c=>q('sqlite',c.name)+' '+c.direction).join(', ')+')'
}
function verifyColumn(kind:TableKind,db:string,column:TableColumnDraft,existing?:ExistingColumn){
 if(!column||column.key&&column.nullable||column.autoIncrement&&!integerType(kind,column.type))throw designError()
 if(column.key!==Boolean(existing?.key)||column.autoIncrement!==Boolean(existing?.draft?.autoIncrement))throw designError('现有主键和自增属性暂不支持此修改方式')
 // Run the same complete field validation as create table, but strip
 // existing key flags for independent validation of the type/default.
 const check={...column,key:false,autoIncrement:false}
 createTableSql(kind,db,{name:'dbex_definition',columns:[check]})
 if(column.autoIncrement&&column.defaultMode!=='none')throw designError()
 return designColumnSql(kind,column)
}
export function compileDesignChanges(snapshot:TableDesignSnapshot,changes:unknown,metadata?:DatabaseCreationOptions):string[]{
 const {kind,database:db,entity}=snapshot
 checkScope(kind,db)
 if(!snapshot.writable||!Array.isArray(changes)||!changes.length||changes.length>200)throw designError('当前对象不支持修改')
 const fields=new Map(snapshot.columns.map(c=>[c.name,c])),indexes=new Map(snapshot.indexes.map(i=>[i.name,i])),constraints=new Map(snapshot.constraints.map(c=>[c.name,c]))
 const target=q(kind,db)+'.'+q(kind,entity),result:string[]=[],alter:string[]=[],touched=new Set<string>()
 const add=(clause:string)=>{if(kind==='sqlite')result.push('ALTER TABLE '+target+' '+clause);else alter.push(clause)}
 // One native ALTER for server engines avoids a sequence of independently
 // committing operations. SQLite executes ordered statements in a transaction.
 for(const raw of changes){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw designError()
  const change=raw as TableChange
  const existing='name' in change?fields.get(change.name):undefined
  const available=new Set(fields.keys())
  if(['rename-column','modify-column','drop-column'].includes(change.kind)&&'name' in change){
   if(touched.has(change.name))throw designError('同一字段请在一次保存中只修改一次')
   touched.add(change.name)
  }
  switch(change.kind){
   case 'add-column':{
    const c=change.column
    if(!c||fields.has(c.name)||[...fields.keys()].some(n=>n.toLowerCase()===c.name.toLowerCase()))throw designError('字段名称重复')
    if(c.key||c.autoIncrement)throw designError('现有主键和自增属性暂不支持此修改方式')
    if(kind==='sqlite'&&c.defaultMode==='current-timestamp')throw designError('SQLite 新增字段不支持此默认表达式')
    add('ADD COLUMN '+verifyColumn(kind,db,c));fields.set(c.name,{name:c.name,type:c.type,nullable:c.nullable,key:false,draft:c});touched.add(c.name);break
   }
   case 'rename-column':{
    if(!existing||existing.protected||[...fields.keys()].some(n=>n.toLowerCase()===change.next?.toLowerCase()))throw designError('字段不存在、受保护或名称重复')
    add('RENAME COLUMN '+q(kind,change.name)+' TO '+q(kind,change.next));fields.delete(change.name);fields.set(change.next,{...existing,name:change.next});touched.add(change.next);for(const [name,i] of indexes)if(i.columns?.includes(change.name))indexes.set(name,{...i,columns:i.columns.map(c=>c===change.name?change.next:c)});break
   }
   case 'modify-column':{
    if(kind==='sqlite'||!existing?.draft||existing.protected||change.column?.name!==change.name)throw designError('该字段需要人工审核或使用原生 SQL 修改')
    let definition=verifyColumn(kind,db,change.column,existing)
    // Retain an existing explicit collation when a textual column is still
    // textual; never accidentally erase its non-default collation.
    if(isMysqlFamily(kind)&&existing.collation&&/^(?:CHAR|VARCHAR|TEXT|TINYTEXT|MEDIUMTEXT|LONGTEXT)$/.test(change.column.type)){
     if(!/^[A-Za-z0-9_]{1,128}$/.test(existing.collation))throw designError()
     definition+=' COLLATE '+existing.collation
    }
    add('MODIFY COLUMN '+definition);fields.set(change.name,{...existing,type:change.column.type,draft:change.column});break
   }
   case 'drop-column':{
    if(!existing||existing.key||existing.protected||fields.size<=1||[...indexes.values()].some(i=>!i.columns?.length||i.columns.includes(change.name)))throw designError('请先处理依赖索引或受保护字段')
    add('DROP COLUMN '+q(kind,change.name));fields.delete(change.name);break
   }
   case 'add-index':{
    const i=change.index
    if(!i||[...indexes.keys()].some(n=>n.toLowerCase()===i.name?.toLowerCase())||i.name?.toUpperCase()==='PRIMARY')throw designError('索引名称重复')
    if(kind==='sqlite')result.push(sqliteIndexSql(db,entity,i,available));else add('ADD '+indexClause(kind,i,available))
    indexes.set(i.name,{name:i.name,definition:'',columns:i.columns.map(c=>c.name),droppable:true});break
   }
   case 'drop-index':{
    const i=indexes.get(change.name)
    if(!i?.droppable||i.primary)throw designError('该索引不支持直接删除')
    if(kind==='sqlite')result.push('DROP INDEX '+q(kind,db)+'.'+q(kind,change.name));else add('DROP INDEX '+q(kind,change.name))
    indexes.delete(change.name);break
   }
   case 'add-foreign':{
    if(!isMysqlFamily(kind)||!change.foreign||constraints.has(change.foreign.name))throw designError('该引擎暂不支持直接修改外键')
    add('ADD '+foreignClause(kind,change.foreign,available,db));constraints.set(change.foreign.name,{name:change.foreign.name,kind:'foreign',definition:''});break
   }
   case 'drop-foreign':{
    const f=constraints.get(change.name)
    if(!isMysqlFamily(kind)||f?.kind!=='foreign'||!f.droppable)throw designError('该引擎暂不支持直接修改外键')
    add('DROP FOREIGN KEY '+q(kind,change.name));constraints.delete(change.name);break
   }
   case 'options':{
    if(!isMysqlFamily(kind))throw designError('该引擎暂不支持直接修改表选项')
    const parts:string[]=[]
    if(change.engine!==undefined){
     if(typeof change.engine!=='string'||!['innodb','myisam','aria','memory'].includes(change.engine.toLowerCase())||metadata&&!metadata.engines.includes(change.engine))throw designError('服务器不支持所选存储引擎')
     parts.push('ENGINE='+change.engine)
    }
    const encoding=databaseEncodingClause(change.encoding,metadata).trim()
    if(encoding)parts.push(encoding)
    if(change.comment!==undefined)parts.push('COMMENT='+designLiteral(change.comment,2048))
    if(!parts.length)throw designError()
    alter.push(...parts);break
   }
   default:throw designError()
  }
 }
 if(alter.length)result.push('ALTER TABLE '+target+'\n  '+alter.join(',\n  '))
 if(!result.length||result.join('\n').length>128*1024)throw designError()
 return result
}
/** Recover a draft only for ordinary native scalar definitions. Unsupported
 * types, generated expressions, ON UPDATE, etc. stay as original metadata. */
export function editableColumn(kind:TableKind,column:ExistingColumn,defaultValue:unknown,autoIncrement=false,unsigned=false):TableColumnDraft|undefined{
 let raw=column.type,nullable=column.nullable
 if(kind==='clickhouse'&&raw.startsWith('Nullable(')&&raw.endsWith(')'))raw=raw.slice(9,-1)
 const match=/^([A-Za-z][A-Za-z0-9]*)(?:\(([\d,\s]+)\))?(?:\s+unsigned)?$/i.exec(raw)
 if(!match)return
 const type=isMysqlFamily(kind)||kind==='sqlite'?match[1]!.toUpperCase():match[1]!
 const normalized=type==='INTEGER'&&isMysqlFamily(kind)?'INT':type
 const params=match[2]||''
 const draft={...newTableColumn(kind,column.name),type:normalized,parameters:isMysqlFamily(kind)&&integerType(kind,normalized)?'':params,nullable,key:column.key,autoIncrement,unsigned,comment:column.comment||''}
 if(defaultValue!==null&&defaultValue!==undefined){
  if(typeof defaultValue!=='string'&&typeof defaultValue!=='number')return
  const v=String(defaultValue)
  if(/^(?:CURRENT_TIMESTAMP(?:\(\))?|now\(\))$/i.test(v))draft.defaultMode='current-timestamp'
  else {draft.defaultMode='literal';draft.defaultValue=v}
 }
 try{verifyColumn(kind,kind==='sqlite'?'main':'dbex',draft,{...column,draft});return draft}catch{return}
}

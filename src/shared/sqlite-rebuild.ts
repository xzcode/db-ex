import {designIdentifier as ident,designColumnSql,createTableSql,newTableColumn,type TableColumnDraft} from './table-designer'
import type {TableDesignSnapshot,TableChange,DesignIndex} from './object-design'
import {indexClause,foreignClause,checkClause,designError} from './object-design'
const q=(name:string)=>ident('sqlite',name)
const fail=(s='SQLite 表重建需要普通、可完整读取的结构')=>designError(s)
const idPattern=/(?:"(?:[^"]|"")+"|\x60(?:[^\x60]|\x60\x60)+\x60|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)/.source
const idRe=new RegExp('^('+idPattern+')')
function unquote(value:string){return value.startsWith('"')?value.slice(1,-1).replaceAll('""','"'):value.charCodeAt(0)===96?value.slice(1,-1).replaceAll(String.fromCharCode(96).repeat(2),String.fromCharCode(96)):value.startsWith('[')?value.slice(1,-1):value}
export interface SqliteRebuildInfo{
 tableSql:string;columns:{name:string;sql:string;draft?:TableColumnDraft;inlinePrimary:boolean}[]
 constraints:{name:string;sql:string;kind:'primary'|'foreign'|'check'|'unique'}[]
 primary:string[];indexes:{name:string;sql:string}[];triggers:{name:string;sql:string}[]
 withoutRowid:boolean;strict:boolean;rowid?:string;rowidAlias?:string;autoIncrement?:string;available:boolean;reason?:string
}
/** Split only complete single native CREATE TABLE metadata. Preserve exact
 * unedited clauses; comments or grammar we cannot classify disable rebuild. */
export function sqliteTableParts(sql:string,entity:string):{parts:string[];tail:string}|undefined{
 const header=new RegExp('^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?('+idPattern+')\\s*\\(','i').exec(sql)
 if(!header||unquote(header[1]!).toLowerCase()!==entity.toLowerCase())return
 const parts:string[]=[];let start=header[0].length,depth=1,quote=''
 for(let i=start;i<sql.length;i++){
  const ch=sql[i]!
  if(quote){
   if(ch===quote){if(quote!==']'&&sql[i+1]===quote){i++;continue}quote=''}
   continue
  }
  if(ch==="'"||ch==='"'||ch.charCodeAt(0)===96||ch==='['){quote=ch==='['?']':ch;continue}
  if(ch===';'||ch==='-'&&sql[i+1]==='-'||ch==='/'&&sql[i+1]==='*')return
  if(ch==='(')depth++
  else if(ch===')'){
   if(--depth===0){parts.push(sql.slice(start,i).trim());const tail=sql.slice(i+1).trim().replace(/;$/,'').trim()
    if(tail&&!/^(?:STRICT|WITHOUT\s+ROWID)(?:\s*,\s*(?:STRICT|WITHOUT\s+ROWID))?$/i.test(tail))return
    return parts.every(Boolean)?{parts,tail}:undefined}
  }else if(ch===','&&depth===1){parts.push(sql.slice(start,i).trim());start=i+1}
 }
}
const stripQuoted=(sql:string)=>sql.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'|\x60(?:[^\x60]|\x60\x60)*\x60|\[[^\]]*\]/g,' Q ')
export function sqliteColumnDraft(name:string,sql:string,meta:{type:string;nullable:boolean;key:boolean;defaultExpression?:string}):TableColumnDraft|undefined{
 const prefix=idRe.exec(sql);if(!prefix||unquote(prefix[1]!)!==name)return
 const body=sql.slice(prefix[0].length).trim(),masked=stripQuoted(body)
 // Refuse lossy regeneration of inline constraints, collation, generated
 // expressions and conflict clauses. They can still survive an unrelated
 // reorder by preserving their exact original native definition.
 if(/\b(?:CHECK|REFERENCES|UNIQUE|COLLATE|GENERATED|CONSTRAINT|CONFLICT|DESC|ASC|AS)\b/i.test(masked))return
 const type=meta.type.toUpperCase()
 if(!['INTEGER','TEXT','REAL','NUMERIC','BLOB'].includes(type))return
 const rawType=new RegExp('^'+type+'(?=\\s|$)','i').exec(body);if(!rawType)return
 const remainder=body.slice(rawType[0].length).trim()
 const literal=/(?:NULL|CURRENT_TIMESTAMP|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|'(?:[^']|'')*')/.source
 if(remainder&&!new RegExp('^(?:(?:NOT NULL|NULL|PRIMARY KEY(?: AUTOINCREMENT)?|DEFAULT '+literal+')(?:\\s+|$))*$','i').test(remainder))return
 const c={...newTableColumn('sqlite',name),type,key:meta.key,nullable:meta.key?false:meta.nullable,autoIncrement:/\bAUTOINCREMENT\b/i.test(masked)}
 const value=meta.defaultExpression
 if(value!==undefined){
  if(/^NULL$/i.test(value))c.defaultMode='null'
  else if(/^CURRENT_TIMESTAMP$/i.test(value))c.defaultMode='current-timestamp'
  else if(/^'(?:[^']|'')*'$/.test(value)){c.defaultMode='literal';c.defaultValue=value.slice(1,-1).replaceAll("''","'")}
  else if(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)){c.defaultMode='literal';c.defaultValue=value}
  else return
 }
 try{createTableSql('sqlite','main',{name:'dbex_field',columns:[{...c,key:false,autoIncrement:false}]});return c}catch{return}
}
export function sqliteRebuildInfo(input:{entity:string;tableSql:string;fields:{name:string;type:string;nullable:boolean;key:boolean;defaultExpression?:string;hidden:boolean}[];primary:string[];indexes:{name:string;sql:string}[];triggers:{name:string;sql:string}[];withoutRowid:boolean;strict:boolean;blocked?:string;rowidAlias?:string}):SqliteRebuildInfo{
 const parsed=sqliteTableParts(input.tableSql,input.entity),columns:SqliteRebuildInfo['columns']=[],constraints:SqliteRebuildInfo['constraints']=[]
 let reason=input.blocked
 if(!parsed)reason??='SQLite 原始定义无法无损解析'
 for(const part of parsed?.parts||[]){
  const token=idRe.exec(part),column=token&&input.fields.find(c=>c.name===unquote(token[1]!))
  if(column){columns.push({name:column.name,sql:part,inlinePrimary:/\bPRIMARY\s+KEY\b/i.test(stripQuoted(part)),draft:sqliteColumnDraft(column.name,part,column)});continue}
  const named=new RegExp('^CONSTRAINT\\s+('+idPattern+')\\s+','i').exec(part)
  const body=named?part.slice(named[0].length):part
  const type=/^(PRIMARY\s+KEY|FOREIGN\s+KEY|CHECK|UNIQUE)(?:\s|\()/i.exec(body)?.[1]?.toUpperCase().replace(/\s+/g,' ')
  if(!type){reason??='SQLite 原始定义无法无损解析';continue}
  constraints.push({name:named?unquote(named[1]!):'constraint-'+constraints.length,sql:part,kind:type==='PRIMARY KEY'?'primary':type==='FOREIGN KEY'?'foreign':type==='CHECK'?'check':'unique'})
 }
 if(input.fields.some(f=>f.hidden)||columns.length!==input.fields.length||columns.some((c,i)=>c.name!==input.fields[i]?.name))reason??='SQLite 特殊字段需要使用原生 SQL'
 const lower=new Set(columns.map(c=>c.name.toLowerCase())),rowid=input.withoutRowid?undefined:['_rowid_','rowid','oid'].find(v=>!lower.has(v))
 if(!input.withoutRowid&&!rowid)reason??='SQLite 隐藏 rowid 无法安全保留'
 const auto=columns.find(c=>/\bAUTOINCREMENT\b/i.test(stripQuoted(c.sql)))?.name
 return {tableSql:input.tableSql,columns,constraints,primary:input.primary,indexes:input.indexes,triggers:input.triggers,strict:input.strict,withoutRowid:input.withoutRowid,rowid,rowidAlias:input.rowidAlias,autoIncrement:auto,available:!reason,reason}
}
export const needsSqliteRebuild=(changes:TableChange[])=>changes.some(c=>['modify-column','move-column','set-primary','add-foreign','drop-foreign','add-check','drop-check','sqlite-options'].includes(c.kind))
export interface SqliteRebuildPlan{prepare:string[];checks:string[];finish:string[];temp:string;preserveSequence:boolean}
function indexSql(entity:string,index:DesignIndex,fields:Set<string>){
 indexClause('sqlite',index,fields)
 return 'CREATE '+(index.unique?'UNIQUE ':'')+'INDEX main.'+q(index.name)+' ON '+q(entity)+' ('+index.columns.map(c=>q(c.name)+' '+c.direction).join(', ')+')'
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
export function compileSqliteRebuild(snapshot:TableDesignSnapshot,changes:TableChange[]):SqliteRebuildPlan{
 const info=snapshot.sqliteRebuild
 if(snapshot.kind!=='sqlite'||snapshot.database!=='main'||!snapshot.writable||!info?.available||!Array.isArray(changes)||!changes.length||changes.length>200)throw fail(info?.reason)
 if(changes.some(c=>c.kind==='rename-column'||c.kind==='drop-column'))throw fail('重建与字段重命名或删除请分开保存')
 const fields=info.columns.map(c=>({...c,draft:c.draft?{...c.draft}:undefined,original:true}))
 const constraints=info.constraints.map(c=>({...c})),indexes=info.indexes.map(i=>({...i})),touched=new Set<string>()
 let primary=[...info.primary],primaryChanged=false,strict=info.strict
 const available=()=>new Set(fields.map(c=>c.name))
 const match=(name:string)=>fields.find(c=>c.name===name)
 for(const c of changes){
  if(!c||typeof c!=='object')throw fail()
  switch(c.kind){
   case 'modify-column':{
    const f=match(c.name)
    if(!f?.draft||!f.original||info.rowidAlias===c.name&&c.column.type!=='INTEGER'||c.column.name!==c.name||touched.has(c.name)||c.column.key!==f.draft.key||c.column.autoIncrement!==f.draft.autoIncrement)throw fail('该字段需要人工审核或使用原生 SQL 修改')
    createTableSql('sqlite','main',{name:'dbex_field',columns:[{...c.column,key:false,autoIncrement:false}]})
    f.draft={...c.column};f.sql=designColumnSql('sqlite',c.column).trim();f.inlinePrimary=c.column.autoIncrement;touched.add(c.name)
    // An INTEGER PRIMARY KEY (without AUTOINCREMENT) is represented by a
    // table-level PK when rebuilt. SQLite retains its rowid alias.
    if(f.original&&info.columns.find(v=>v.name===f.name)?.inlinePrimary&&!c.column.autoIncrement)primaryChanged=true
    break
   }
   case 'add-column':{
    const d=c.column
    if(!d||[...available()].some(n=>n.toLowerCase()===d.name.toLowerCase())||d.name.toLowerCase()===info.rowid||d.key||d.autoIncrement)throw fail()
    createTableSql('sqlite','main',{name:'dbex_field',columns:[d]})
    fields.push({name:d.name,sql:designColumnSql('sqlite',d).trim(),draft:{...d},inlinePrimary:false,original:false});break
   }
   case 'move-column':{
    const f=match(c.name)
    if(!f||c.after===c.name||c.after!==null&&!match(c.after))throw fail()
    fields.splice(fields.indexOf(f),1);fields.splice(c.after===null?0:fields.findIndex(v=>v.name===c.after)+1,0,f);break
   }
   case 'set-primary':{
    if(!Array.isArray(c.columns)||c.columns.length>32||new Set(c.columns).size!==c.columns.length||c.columns.some(n=>typeof n!=='string'||!match(n)))throw fail('主键字段无效')
    if(!same(primary,c.columns)){primary=[...c.columns];primaryChanged=true}
    break
   }
   case 'add-index':{
    const i=c.index
    if(!i||indexes.some(v=>v.name.toLowerCase()===i.name.toLowerCase())||snapshot.indexes.some(v=>!v.droppable&&v.name.toLowerCase()===i.name.toLowerCase()))throw fail('索引名称重复')
    indexes.push({name:i.name,sql:indexSql(snapshot.entity,i,available())});break
   }
   case 'drop-index':{const i=indexes.find(v=>v.name===c.name);if(!i)throw fail('该索引不支持直接删除');indexes.splice(indexes.indexOf(i),1);break}
   case 'add-foreign':case 'add-check':{
    if(c.kind==='add-foreign'&&c.foreign.parent.toLowerCase()===snapshot.entity.toLowerCase())throw fail('SQLite 自引用外键需要专用迁移')
    const name=c.kind==='add-foreign'?c.foreign.name:c.check.name
    if(constraints.some(v=>v.name.toLowerCase()===name.toLowerCase()))throw fail('约束名称重复')
    constraints.push({name,sql:c.kind==='add-foreign'?foreignClause('sqlite',c.foreign,available(),'main'):checkClause('sqlite',c.check,available()),kind:c.kind==='add-foreign'?'foreign':'check'});break
   }
   case 'drop-foreign':case 'drop-check':{
    const f=constraints.find(v=>v.name===c.name&&v.kind===(c.kind==='drop-foreign'?'foreign':'check'))
    if(!f)throw fail('约束不存在');constraints.splice(constraints.indexOf(f),1);break
   }
   case 'sqlite-options':if(typeof c.strict!=='boolean')throw fail();strict=c.strict;break
   default:throw fail()
  }
 }
 if(info.withoutRowid&&!primary.length)throw fail('WITHOUT ROWID 表必须保留主键')
 if(primaryChanged){
  // Reconstruct only simple primary clauses. Special collation / conflict
  // semantics must never silently be lost.
  if(info.constraints.some(c=>c.kind==='primary'&&!new RegExp('^(?:CONSTRAINT\\s+'+idPattern+'\\s+)?PRIMARY\\s+KEY\\s*\\(\\s*'+idPattern+'(?:\\s*,\\s*'+idPattern+')*\\s*\\)$','i').test(c.sql)))throw fail('复杂主键需要使用原生 SQL')
  for(const f of fields){
   const was=info.primary.includes(f.name),now=primary.includes(f.name)
   if(was||now){
    if(!f.draft)throw fail('复杂主键需要使用原生 SQL')
    if(f.draft.autoIncrement&&(primary.length!==1||!now))throw fail('请保留原自增主键')
    const next={...f.draft,key:now,nullable:now?false:f.draft.nullable}
    createTableSql('sqlite','main',{name:'dbex_field',columns:[{...next,key:false,autoIncrement:false}]})
    f.draft=next;f.sql=designColumnSql('sqlite',next).trim();f.inlinePrimary=next.autoIncrement
   }
  }
  for(let i=constraints.length-1;i>=0;i--)if(constraints[i]!.kind==='primary')constraints.splice(i,1)
  if(primary.length&&!fields.some(f=>f.inlinePrimary))constraints.unshift({name:'PRIMARY',kind:'primary',sql:'PRIMARY KEY ('+primary.map(q).join(', ')+')'})
 }
 const nextAlias=info.withoutRowid?undefined:primaryChanged?(primary.length===1&&fields.find(f=>f.name===primary[0])?.draft?.type==='INTEGER'?primary[0]:undefined):info.rowidAlias
 // Retain rowid identity. Introducing an integer PK alias is accepted only
 // when existing values already equal their original rowid. No hidden
 // rowid is silently regenerated, including after reordering.
 if(!info.withoutRowid&&!info.rowid)throw fail()
 const temp='dbex_rebuild_'+snapshot.revision.slice(0,24)
 if(!/^[a-f0-9]{24}$/.test(snapshot.revision.slice(0,24)))throw fail()
 const source='main.'+q(snapshot.entity),dest='main.'+q(temp),tail=[info.withoutRowid?'WITHOUT ROWID':'',strict?'STRICT':''].filter(Boolean).join(', ')
 const create='CREATE TABLE '+dest+' (\n  '+[...fields.map(c=>c.sql),...constraints.map(c=>c.sql)].join(',\n  ')+'\n)'+(tail?' '+tail:'')
 const retained=fields.filter(f=>f.original).map(f=>f.name)
 const columns=[...retained],select=[...retained].map(q)
 if(!info.withoutRowid&&!nextAlias){columns.unshift(info.rowid!);select.unshift(q(info.rowid!))}
 const copy='INSERT INTO '+dest+' ('+columns.map(q).join(', ')+') SELECT '+select.join(', ')+' FROM '+source
 // Join by original rowid, or the unchanged WITHOUT ROWID primary key.
 // Refuse changing a WITHOUT ROWID key during this first rebuild path.
 if(info.withoutRowid&&!same(info.primary,primary))throw fail('WITHOUT ROWID 主键变更需要专用迁移')
 const join=info.withoutRowid?info.primary.map(n=>'s.'+q(n)+' IS d.'+q(n)).join(' AND '):'s.'+q(info.rowid!)+'=d.'+q(info.rowid!)
 const probe=info.withoutRowid?'d.'+q(info.primary[0]!):'d.'+q(info.rowid!)
 const differs=retained.map(n=>'(typeof(s.'+q(n)+')<>typeof(d.'+q(n)+') OR NOT (s.'+q(n)+' COLLATE BINARY IS d.'+q(n)+' COLLATE BINARY))').join(' OR ')
 const checks=['SELECT (SELECT count(*) FROM '+source+') <> (SELECT count(*) FROM '+dest+') AS mismatch','SELECT 1 AS mismatch FROM '+source+' s LEFT JOIN '+dest+' d ON '+join+' WHERE '+probe+' IS NULL OR '+differs+' LIMIT 1']
 if(!info.withoutRowid&&nextAlias)checks.unshift('SELECT 1 AS mismatch FROM '+source+' WHERE NOT ('+q(nextAlias)+' IS '+q(info.rowid!)+') LIMIT 1')
 return {temp,prepare:[create,copy],checks,finish:['DROP TABLE '+source,'ALTER TABLE '+dest+' RENAME TO '+q(snapshot.entity),...indexes.map(i=>i.sql),...info.triggers.map(t=>t.sql)],preserveSequence:!!info.autoIncrement&&fields.some(f=>f.name===info.autoIncrement&&/\bAUTOINCREMENT\b/i.test(stripQuoted(f.sql)))}
}

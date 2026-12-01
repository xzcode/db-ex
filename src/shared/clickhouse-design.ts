import {compileDesignExpression} from './design-expression'
import type {TableColumnDraft} from './table-designer'
export const clickHouseEngines=['MergeTree','ReplacingMergeTree','SummingMergeTree','AggregatingMergeTree','CollapsingMergeTree','VersionedCollapsingMergeTree']
export interface ClickHouseDesignOptions{versionColumn?:string;deletedColumn?:string;signColumn?:string;sumColumns?:string[];orderExpression?:string;partitionExpression?:string;primaryExpression?:string;sampleExpression?:string;ttlExpression?:string;settings?:Record<string,string>}
const fail=(s='ClickHouse 表结构参数无效'):never=>{throw Error('OBJECT_DESIGN: '+s)}
const q=(s:string)=>'"'+s.replaceAll('"','""')+'"'
export function clickHouseType(input:string):string{
 if(typeof input!=='string'||input.length>512)return fail()
 const tokens=input.match(/[A-Za-z][A-Za-z0-9]*|\d+|[(),]/g)||[]
 if(tokens.join('')!==input.replace(/\s+/g,''))return fail()
 let at=0,depth=0
 function type():string{
  if(++depth>16)return fail();try{
   const name=tokens[at++];if(!name)return fail()
   const scalar=/^(?:U?Int(?:8|16|32|64|128|256)|Float(?:32|64)|String|Date|Date32|DateTime|UUID|IPv4|IPv6|Bool)$/.test(name)
   if(scalar)return name
   if(tokens[at++]!=='(')return fail()
   const args:string[]=[]
   if(['Array','Map','Tuple','LowCardinality','Nullable'].includes(name)){
    do{args.push(type());if(tokens[at]!==',')break;at++}while(true)
    if(name==='Map'&&args.length!==2||['Array','LowCardinality','Nullable'].includes(name)&&args.length!==1||name==='Tuple'&&!args.length||name==='Nullable'&&/^(?:Array|Map|Tuple|Nullable)\(/.test(args[0]!))return fail()
   }else if(['Decimal','Decimal32','Decimal64','Decimal128','Decimal256','FixedString','DateTime64'].includes(name)){
    do{const n=tokens[at++];if(!n||!/^\d+$/.test(n))return fail();args.push(String(Number(n)));if(tokens[at]!==',')break;at++}while(true)
    const n=Number(args[0]),scale=Number(args[1])
    if(name==='Decimal'?(args.length!==2||n<1||n>76||scale>n):args.length!==1||n<(name==='FixedString'?1:0)||n>(name==='FixedString'?1048576:name==='DateTime64'?9:({Decimal32:9,Decimal64:18,Decimal128:38,Decimal256:76} as Record<string,number>)[name]!))return fail()
   }else return fail()
   if(tokens[at++]!==')')return fail();return name+'('+args.join(', ')+')'
  }finally{depth--}
 }
 const out=type();if(at!==tokens.length)return fail();return out
}
export function clickHouseCodec(input:string){
 if(typeof input!=='string'||input.length>512)return fail()
 const list=input.split(',').map(v=>v.trim())
 return list.map(v=>{
  const m=/^(Delta|DoubleDelta|Gorilla|T64|ZSTD|LZ4|LZ4HC|NONE)(?:\((\d+)\))?$/.exec(v);if(!m)return fail('压缩编码无效')
  if(m[2]!==undefined){const n=Number(m[2]);if(m[1]==='ZSTD'?n<1||n>22:m[1]==='LZ4HC'?n<0||n>12:m[1]==='Delta'?![1,2,4,8].includes(n):true)return fail('压缩编码无效')}
  return m[1]+(m[2]!==undefined?'('+Number(m[2])+')':'')
 }).join(', ')
}
export function clickHouseEngineClause(engine:string,options:ClickHouseDesignOptions|undefined,columns:TableColumnDraft[]){
 if(!clickHouseEngines.includes(engine))return fail()
 const o=options||{},find=(name:string|undefined)=>{const c=columns.find(c=>c.name===name);if(!c||c.nullable||c.generatedMode&&c.generatedMode!=='none')return fail('引擎参数字段无效');return c},args:string[]=[]
 if(o.versionColumn){if(!['ReplacingMergeTree','VersionedCollapsingMergeTree'].includes(engine))return fail();const c=find(o.versionColumn);if(!/^(?:U?Int\d+|Date|Date32|DateTime|DateTime64)$/.test(c.type))return fail();args.push(q(c.name))}
 if(o.deletedColumn){if(engine!=='ReplacingMergeTree'||!o.versionColumn||find(o.deletedColumn).type!=='UInt8')return fail();args.push(q(o.deletedColumn))}
 if(['CollapsingMergeTree','VersionedCollapsingMergeTree'].includes(engine)){const sign=find(o.signColumn);if(sign.type!=='Int8'||engine==='VersionedCollapsingMergeTree'&&!o.versionColumn)return fail('折叠引擎需要 Int8 符号字段和所需版本字段');args.unshift(q(sign.name))}else if(o.signColumn)return fail()
 if(o.sumColumns?.length){if(engine!=='SummingMergeTree'||new Set(o.sumColumns).size!==o.sumColumns.length)return fail();args.push('('+o.sumColumns.map(n=>{const c=find(n);if(!/^(?:U?Int\d+|Float\d+|Decimal\d*)$/.test(c.type))return fail();return q(n)}).join(', ')+')')}
 return engine+(args.length?'('+args.join(', ')+')':'')
}
export const clickHouseSettingNames=['index_granularity','index_granularity_bytes','min_rows_for_wide_part','min_bytes_for_wide_part','parts_to_delay_insert','parts_to_throw_insert','merge_with_ttl_timeout','ttl_only_drop_parts'] as const
export function clickHouseSettings(settings:Record<string,string>|undefined){
 if(settings===undefined)return ''
 if(!settings||typeof settings!=='object'||Array.isArray(settings))return fail()
 return Object.entries(settings).map(([key,value])=>{if(!clickHouseSettingNames.includes(key as typeof clickHouseSettingNames[number])||typeof value!=='string'||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||key==='index_granularity'&&Number(value)<1||key==='ttl_only_drop_parts'&&!['0','1'].includes(value))return fail('MergeTree 设置无效');return key+' = '+value}).join(', ')
}
export function clickHouseCreateOptions(o:ClickHouseDesignOptions|undefined){
 if(!o)return ''
 let sql=''
 for(const [key,clause] of [['partitionExpression','PARTITION BY'],['primaryExpression','PRIMARY KEY'],['sampleExpression','SAMPLE BY'],['ttlExpression','TTL']] as const)if(o[key])sql+=' '+clause+' '+compileDesignExpression('clickhouse',o[key])
 const settings=clickHouseSettings(o.settings);if(settings)sql+=' SETTINGS '+settings
 return sql
}
export function clickHouseColumnDraft(input:{name:string;type:string;key:boolean;defaultKind:string;expression:string;codec:string;comment:string}):TableColumnDraft|undefined{
 try{
  let type=input.type,nullable=false
  if(type.startsWith('Nullable(')){nullable=true;type=type.slice(9,-1)}
  else if(type.startsWith('LowCardinality(Nullable(')){nullable=true;type='LowCardinality('+type.slice(24,-2)+')'}
  clickHouseType(type)
  const m=/^([A-Za-z][A-Za-z0-9]*)(?:\((.*)\))?$/.exec(type);if(!m)return
  const d:TableColumnDraft={name:input.name,type:m[1]!,parameters:m[2]||'',nullable,key:input.key,autoIncrement:false,unsigned:false,defaultMode:'none',defaultValue:'',comment:input.comment}
  if(input.defaultKind==='DEFAULT'){
   if(input.expression==='NULL')d.defaultMode='null'
   else{d.defaultMode='expression';d.defaultValue=compileDesignExpression('clickhouse',input.expression)}
  }else if(['MATERIALIZED','ALIAS'].includes(input.defaultKind)){d.generatedMode=input.defaultKind==='MATERIALIZED'?'materialized':'alias';d.generatedExpression=compileDesignExpression('clickhouse',input.expression)}
  else if(input.defaultKind)return
  if(input.codec)d.codec=clickHouseCodec(input.codec.replace(/^CODEC\((.*)\)$/,'$1'))
  return d
 }catch{return}
}

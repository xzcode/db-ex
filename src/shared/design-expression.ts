import type {TableKind} from './table-designer'

type Token={kind:'word'|'identifier'|'string'|'number'|'symbol';value:string}
const fail=():never=>{throw Error('OBJECT_DESIGN: 表达式语法无效或包含不支持的函数')}
const common='ABS ROUND FLOOR CEIL CEILING LOWER UPPER LENGTH COALESCE IFNULL NULLIF TRIM LTRIM RTRIM SUBSTR SUBSTRING REPLACE HEX'.split(' ')
const names:Record<TableKind,string[]>={
 mysql:[...common,'LCASE','UCASE','CONCAT','CONCAT_WS','CHAR_LENGTH','JSON_ARRAY','JSON_OBJECT','JSON_EXTRACT','JSON_UNQUOTE','UUID','UUID_TO_BIN','NOW','CURRENT_TIMESTAMP','CURRENT_DATE','CURRENT_TIME','DATE','YEAR','MONTH','DAY','DATE_ADD','DATE_SUB','IF','GREATEST','LEAST','MOD','RAND','UNHEX'],
 mariadb:[...common,'LCASE','UCASE','CONCAT','CONCAT_WS','CHAR_LENGTH','JSON_ARRAY','JSON_OBJECT','JSON_EXTRACT','JSON_UNQUOTE','UUID','NOW','CURRENT_TIMESTAMP','CURRENT_DATE','CURRENT_TIME','DATE','YEAR','MONTH','DAY','DATE_ADD','DATE_SUB','IF','GREATEST','LEAST','MOD','RAND','UNHEX'],
 sqlite:[...common,'DATE','TIME','DATETIME','JULIANDAY','UNIXEPOCH','STRFTIME','JSON','JSON_ARRAY','JSON_OBJECT','JSON_EXTRACT','INSTR','UNICODE','CHAR','PRINTF','IIF','RANDOM','RANDOMBLOB','ZEROBLOB'],
 clickhouse:['abs','round','floor','ceil','lower','upper','length','coalesce','ifNull','nullIf','trim','substring','replaceAll','hex','unhex','concat','if','multiIf','greatest','least','toDate','toDateTime','toDateTime64','toYYYYMM','toYYYYMMDD','toStartOfMonth','toStartOfDay','toUInt8','toUInt16','toUInt32','toUInt64','toInt32','toInt64','toFloat64','toString','toUUID','generateUUIDv4','now','now64','today','tuple','cityHash64','sipHash64','intHash32','array','map','toIntervalDay','toIntervalHour','toIntervalMonth','toIntervalYear'],
}
const reserved=new Set('SELECT FROM JOIN UNION INTERSECT EXCEPT WITH INSERT UPDATE DELETE DROP ALTER CREATE REPLACE TRUNCATE CALL SET USE INTO AS ORDER GROUP HAVING LIMIT OFFSET RETURNING WINDOW OVER EXISTS COLLATE CAST CONVERT WHERE AND OR NOT IS IN LIKE BETWEEN TRUE FALSE NULL CASE WHEN THEN ELSE END INTERVAL'.split(' '))
function tokenize(text:string,kind:TableKind):Token[]{
 const out:Token[]=[]
 for(let i=0;i<text.length;){
  const c=text[i]!
  if(/\s/.test(c)){i++;continue}
  if(/[\u0000-\u001f\u007f\\;#?@]/.test(c)||text.startsWith('--',i)||text.startsWith('/*',i))return fail()
  if(c==='"'&&(kind==='mysql'||kind==='mariadb'))return fail()
  if(c==="'"||c==='"'||c==='`'){
   let value='',closed=false;i++
   while(i<text.length){const ch=text[i++]!;if(/[\u0000-\u001f\u007f\\]/.test(ch))return fail();if(ch===c){if(text[i]===c){value+=c;i++;continue}closed=true;break}value+=ch}
   if(!closed||c!=="'"&&!value)return fail()
   out.push({kind:c==="'"?'string':'identifier',value});continue
  }
  const rest=text.slice(i),number=/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest)?.[0],word=/^[A-Za-z_\u0080-\uFFFF][A-Za-z_0-9$\u0080-\uFFFF]*/.exec(rest)?.[0],symbol=/^(?:<>|!=|<=|>=|[=<>+*/%,()-])/.exec(rest)?.[0]
  if(number){out.push({kind:'number',value:number});i+=number.length}
  else if(word){out.push({kind:'word',value:word});i+=word.length}
  else if(symbol){out.push({kind:'symbol',value:symbol});i+=symbol.length}
  else return fail()
 }
 return out
}
/** Parse a scalar expression and regenerate every token. Statement clauses,
 * comments, parameters, subqueries and unregistered/UDF calls cannot pass. */
export function compileDesignExpression(kind:TableKind,input:unknown):string{
 if(typeof input!=='string'||!input.trim()||input.length>16384)return fail()
 const ts=tokenize(input,kind),functions=new Map(names[kind].map(n=>[n.toUpperCase(),n])),quote=kind==='mysql'||kind==='mariadb'?'`':'"'
 let at=0,depth=0
 const ident=(s:string)=>quote+s.replaceAll(quote,quote+quote)+quote
 const word=(s:string)=>ts[at]?.kind==='word'&&ts[at]!.value.toUpperCase()===s
 const symbol=(s:string)=>ts[at]?.kind==='symbol'&&ts[at]!.value===s
 const take=(s:string)=>{if(!word(s)&&!symbol(s))return false;at++;return true}
 const expect=(s:string)=>{if(!take(s))fail()}
 const nested=(fn:()=>string)=>{if(++depth>64)fail();try{return fn()}finally{depth--}}
 function primary():string{
  if(take('(')){const value=nested(or);expect(')');return '('+value+')'}
  if(take('CASE')){const parts=['CASE'];if(!word('WHEN'))parts.push(nested(or));let count=0;while(take('WHEN')){parts.push('WHEN',nested(or));expect('THEN');parts.push('THEN',nested(or));count++}if(take('ELSE'))parts.push('ELSE',nested(or));expect('END');if(!count)fail();parts.push('END');return parts.join(' ')}
  if(take('INTERVAL')){if(kind==='sqlite')return fail();const n=ts[at++],unit=ts[at++];if(n?.kind!=='number'||!/^\d+$/.test(n.value)||unit?.kind!=='word'||!['YEAR','MONTH','WEEK','DAY','HOUR','MINUTE','SECOND'].includes(unit.value.toUpperCase()))return fail();return 'INTERVAL '+n.value+' '+unit.value.toUpperCase()}
  const token=ts[at++];if(!token)return fail()
  if(token.kind==='number')return token.value
  if(token.kind==='string')return "'"+token.value.replaceAll("'","''")+"'"
  if(token.kind==='identifier')return ident(token.value)
  if(token.kind!=='word')return fail()
  const key=token.value.toUpperCase()
  if(['NULL','TRUE','FALSE'].includes(key))return key
  // SHOW CREATE normalizes MySQL expression strings to explicit UTF-8
  // introducers. Retain the introducer: dropping it can change collation.
  // Other native charsets stay read-only because re-encoding their displayed
  // literal as UTF-8 could change the original byte value.
  if((kind==='mysql'||kind==='mariadb')&&/^_(?:UTF8|UTF8MB3|UTF8MB4)$/.test(key)&&ts[at]?.kind==='string'){
   const value=ts[at++]!.value
   if(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)||key!=='_UTF8MB4'&&[...value].some(c=>c.codePointAt(0)!>0xffff))return fail()
   return key.toLowerCase()+"'"+value.replaceAll("'","''")+"'"
  }
  if(take('(')){
   const fn=functions.get(key);if(!fn)return fail();const args:string[]=[]
   if(!symbol(')'))do{args.push(nested(or))}while(take(','))
   expect(')');return fn+'('+args.join(', ')+')'
  }
  if(['CURRENT_TIMESTAMP','CURRENT_DATE','CURRENT_TIME'].includes(key)&&kind!=='clickhouse')return key
  if(reserved.has(key))return fail()
  return ident(token.value)
 }
 function unary():string{if(take('+'))return '(+'+nested(unary)+')';if(take('-'))return '(-'+nested(unary)+')';return primary()}
 function product():string{let left=unary();while(['*','/','%'].some(symbol)){const op=ts[at++]!.value;left='('+left+' '+op+' '+unary()+')'}return left}
 function sum():string{let left=product();while(symbol('+')||symbol('-')){const op=ts[at++]!.value;left='('+left+' '+op+' '+product()+')'}return left}
 function compare():string{
  const left=sum()
  if(take('IS')){const not=take('NOT'),value=['NULL','TRUE','FALSE'].find(word);if(!value)return fail();at++;return '('+left+' IS '+(not?'NOT ':'')+value+')'}
  if(ts[at]?.kind==='symbol'&&['=','!=','<>','<','>','<=','>='].includes(ts[at]!.value)){const op=ts[at++]!.value;return '('+left+' '+op+' '+sum()+')'}
  const neg=take('NOT'),prefix=neg?'NOT ':''
  if(take('IN')){expect('(');const values:string[]=[];do{values.push(nested(sum))}while(take(','));expect(')');return '('+left+' '+prefix+'IN ('+values.join(', ')+'))'}
  if(take('BETWEEN')){const lo=sum();expect('AND');return '('+left+' '+prefix+'BETWEEN '+lo+' AND '+sum()+')'}
  if(take('LIKE'))return '('+left+' '+prefix+'LIKE '+sum()+')'
  if(neg)return fail();return left
 }
 function not():string{return take('NOT')?'(NOT '+nested(not)+')':compare()}
 function and():string{let left=not();while(take('AND'))left='('+left+' AND '+not()+')';return left}
 function or():string{let left=and();while(take('OR'))left='('+left+' OR '+and()+')';return left}
 const sql=or();if(at!==ts.length)return fail();return sql
}

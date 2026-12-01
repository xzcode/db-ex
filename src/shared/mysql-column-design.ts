import {newTableColumn,designColumnSql,type TableColumnDraft} from './table-designer'
import {compileDesignExpression} from './design-expression'
/** Consume one balanced native token without treating quoted punctuation as SQL. */
function parenthesized(s:string):[string,string]|undefined{
 if(s[0]!=='(')return
 let depth=0,quote=''
 for(let i=0;i<s.length;i++){const ch=s[i]!;if(ch==='\\')return
  if(quote){if(ch===quote){if(s[i+1]===quote)i++;else quote=''}continue}
  if(["'",'"','`'].includes(ch)){quote=ch;continue}
  if(ch==='(')depth++;if(ch===')'&&--depth===0)return [s.slice(1,i),s.slice(i+1).trimStart()]
 }
}
function literal(s:string):[string,string]|undefined{
 const m=/^'((?:[^'\\]|'')*)'/.exec(s);return m?[m[1]!.replaceAll("''","'"),s.slice(m[0].length).trimStart()]:undefined
}
/** Fully consume a SHOW CREATE column. Any unrepresented clause keeps the
 * column read-only; expression defaults, generated columns and ON UPDATE
 * are reconstructed only after all original attributes are recognized. */
export function mysqlNativeColumnDraft(kind:'mysql'|'mariadb',name:string,native:string,key:boolean):TableColumnDraft|undefined{
 try{
  const prefix=/^`((?:[^`]|``)+)`\s+([a-z][a-z0-9]*)/i.exec(native)
  if(!prefix||prefix[1]!.replaceAll('``','`')!==name)return
  const d=newTableColumn(kind,name);d.key=key;d.autoIncrement=false;d.nullable=!key;d.type=prefix[2]!.toUpperCase();if(d.type==='INTEGER')d.type='INT'
  let rest=native.slice(prefix[0].length).trimStart()
  if(rest.startsWith('(')){
   const p=parenthesized(rest);if(!p)return;rest=p[1]
   if(['ENUM','SET'].includes(d.type)){
    let values=p[0].trim();d.enumValues=[]
    while(values){const v=literal(values);if(!v)return;d.enumValues.push(v[0]);values=v[1];if(values){if(values[0]!==',')return;values=values.slice(1).trimStart();if(!values)return}}
   }else d.parameters=/^(?:BIGINT|INT|MEDIUMINT|SMALLINT|TINYINT)$/.test(d.type)?'':p[0]
  }
  const seen=new Set<string>()
  while(rest){
   const simple=/^(UNSIGNED|NOT NULL|NULL|AUTO_INCREMENT|CHARACTER SET\s+[A-Za-z0-9_]+|COLLATE\s+[A-Za-z0-9_]+)(?=\s|$)/i.exec(rest)
   if(simple){const clause=simple[0],upper=clause.toUpperCase(),k=upper.split(' ')[0]!;if(seen.has(k))return;seen.add(k);rest=rest.slice(clause.length).trimStart();if(upper==='UNSIGNED')d.unsigned=true;else if(upper==='NOT NULL')d.nullable=false;else if(upper==='NULL')d.nullable=true;else if(upper==='AUTO_INCREMENT')d.autoIncrement=true;else if(upper.startsWith('CHARACTER'))d.charset=clause.split(/\s+/)[2];else d.collation=clause.split(/\s+/)[1];continue}
   const generated=/^GENERATED ALWAYS AS\s*/i.exec(rest)
   if(generated){if(seen.has('GENERATED'))return;seen.add('GENERATED');const p=parenthesized(rest.slice(generated[0].length));if(!p)return;const mode=/^(VIRTUAL|STORED|PERSISTENT)(?=\s|$)/i.exec(p[1]);if(!mode)return;d.generatedMode=mode[1]!.toUpperCase()==='VIRTUAL'?'virtual':'stored';d.generatedExpression=compileDesignExpression(kind,p[0]);rest=p[1].slice(mode[0].length).trimStart();continue}
   if(/^DEFAULT\s/i.test(rest)){
    if(seen.has('DEFAULT'))return;seen.add('DEFAULT');rest=rest.slice(7).trimStart()
    const l=literal(rest),p=parenthesized(rest),simpleValue=/^(NULL|CURRENT_TIMESTAMP(?:\([0-6]?\))?|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(?=\s|$)/i.exec(rest)
    if(l){d.defaultMode='literal';d.defaultValue=l[0];rest=l[1]}
    else if(p){d.defaultMode='expression';d.defaultValue=compileDesignExpression(kind,p[0]);rest=p[1]}
    else if(simpleValue){const v=simpleValue[1]!;rest=rest.slice(simpleValue[0].length).trimStart();if(v.toUpperCase()==='NULL')d.defaultMode='null';else if(/^CURRENT_TIMESTAMP/i.test(v)){const precision=/\((\d)\)/.exec(v)?.[1];if(precision&&precision!==d.parameters)return;d.defaultMode='current-timestamp'}else{d.defaultMode='literal';d.defaultValue=v}}
    else{
     const stop=rest.search(/\s+(?:COMMENT|ON UPDATE|NOT NULL|NULL|COLLATE|AUTO_INCREMENT)\b/i),value=stop<0?rest:rest.slice(0,stop)
     d.defaultMode='expression';d.defaultValue=compileDesignExpression(kind,value);rest=stop<0?'':rest.slice(stop).trimStart()
    }
    continue
   }
   const update=/^ON UPDATE CURRENT_TIMESTAMP(?:\(([0-6]?)\))?(?=\s|$)/i.exec(rest)
   if(update){if(seen.has('UPDATE')||update[1]&&update[1]!==d.parameters)return;seen.add('UPDATE');d.onUpdate='current-timestamp';rest=rest.slice(update[0].length).trimStart();continue}
   if(/^COMMENT\s/i.test(rest)){if(seen.has('COMMENT'))return;seen.add('COMMENT');const value=literal(rest.slice(7).trimStart());if(!value)return;d.comment=value[0];rest=value[1];continue}
   return
  }
  designColumnSql(kind,d);return d
 }catch{return}
}

import {createHash} from 'node:crypto'
import type {TableDesignSnapshot} from '../../shared/object-design'
import {designError,compileDesignChanges} from '../../shared/object-design'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
export function sealDesign(input:Omit<TableDesignSnapshot,'revision'>):TableDesignSnapshot{
 return {...input,revision:createHash('sha256').update(JSON.stringify(input)).digest('hex')}
}
export function verifyDesign(actual:TableDesignSnapshot,baseline:unknown,changes:unknown,metadata?:DatabaseCreationOptions){
 if(!baseline||typeof baseline!=='object'||JSON.stringify(baseline)!==JSON.stringify(actual))throw designError('表结构已变化，请重新加载')
 return compileDesignChanges(actual,changes,metadata)
}

/** Read top-level native column/constraint declarations without executing
 * any raw expression. Used only for server-generated ClickHouse metadata. */
export function nativeDefinitionParts(sql:string):string[]{
 if(!/^CREATE\s+TABLE\s+/i.test(sql))return []
 let quote='',depth=0,start=-1;const parts:string[]=[]
 for(let i=0;i<sql.length;i++){
  const ch=sql[i]!
  if(quote){if(ch==='\\'){i++;continue}if(ch===quote){if(sql[i+1]===quote)i++;else quote=''}continue}
  if(ch==="'"||ch==='"'||ch.charCodeAt(0)===96){quote=ch;continue}
  if(ch==='('){if(depth++===0)start=i+1;continue}
  if(ch===')'&&depth){if(--depth===0){parts.push(sql.slice(start,i).trim());return parts}}
  if(ch===','&&depth===1){parts.push(sql.slice(start,i).trim());start=i+1}
 }
 return []
}
export function nativeCheckMetadata(sql:string):import('../../shared/object-design').ExistingConstraint[]{
 const identifier=/(?:\x60(?:[^\x60\\]|\x60\x60)+\x60|"(?:[^"\\]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)/.source
 const re=new RegExp('^CONSTRAINT\\s+('+identifier+')\\s+(CHECK|ASSUME)\\s+','i')
 return nativeDefinitionParts(sql).flatMap(part=>{
  const m=re.exec(part);if(!m)return []
  const token=m[1]!,first=token[0]!,name=first==='"'||first.charCodeAt(0)===96?token.slice(1,-1).replaceAll(first+first,first):token
  return [{name,kind:m[2]!.toUpperCase()==='CHECK'?'check' as const:'other' as const,definition:part,droppable:m[2]!.toUpperCase()==='CHECK'}]
 })
}

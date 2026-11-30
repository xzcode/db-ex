import {randomUUID} from 'node:crypto'
import {normalizeCompareBatch,type ComparePreset} from '../../shared/data-compare'
type IO={read():Promise<unknown>;write(values:ComparePreset[]):Promise<void>}
const invalid=()=>Error('DATA_COMPARE: 比较配置无效')
export class ComparePresetStore{
 private pending:Promise<unknown>=Promise.resolve()
 constructor(private io:IO){}
 private run<T>(fn:()=>Promise<T>){const next=this.pending.then(fn,fn);this.pending=next.catch(()=>{});return next}
 private name(value:unknown){if(typeof value!=='string'||!value.trim()||value.length>200||/[\u0000-\u001f]/.test(value))throw invalid();return value.trim()}
 private async read(){
  const rows=await this.io.read();if(!Array.isArray(rows))throw invalid()
  return rows.map(v=>{if(!v||typeof v.id!=='string'||!/^[a-f0-9-]{36}$/i.test(v.id)||typeof v.updatedAt!=='string')throw invalid();return {id:v.id,name:this.name(v.name),requests:normalizeCompareBatch(v.requests),updatedAt:v.updatedAt} as ComparePreset})
 }
 list(){return this.run(async()=>structuredClone(await this.read()))}
 save(input:unknown,id?:string){return this.run(async()=>{
  if(!input||typeof input!=='object')throw invalid()
  const raw=input as {name:unknown;requests:unknown},name=this.name(raw.name),requests=normalizeCompareBatch(raw.requests),values=await this.read()
  if(id!==undefined&&!values.some(v=>v.id===id)||values.some(v=>v.id!==id&&v.name.toLowerCase()===name.toLowerCase()))throw invalid()
  const item={id:id||randomUUID(),name,requests,updatedAt:new Date().toISOString()}
  await this.io.write([item,...values.filter(v=>v.id!==item.id)]);return structuredClone(item)
 })}
 remove(id:unknown){return this.run(async()=>{if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id))throw invalid();await this.io.write((await this.read()).filter(v=>v.id!==id))})}
}

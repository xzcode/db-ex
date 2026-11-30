const invalid=()=>new Error('FILE_TRANSFER: 文件记录格式无效')
export function canonicalBinary(value:string){if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw invalid();return value}
export function sqlFileValue(value:unknown):string|number|null|Buffer|bigint{
 if(value===null||typeof value==='string')return value
 if(typeof value==='boolean')return value?1:0
 if(typeof value==='number'&&Number.isFinite(value)&&(!Number.isInteger(value)||Number.isSafeInteger(value)))return value
 if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===1){
  const v=value as Record<string,unknown>
  if(typeof v.$dbexInteger==='string'&&/^-?\d+$/.test(v.$dbexInteger))return BigInt(v.$dbexInteger)
  if(typeof v.$dbexReal==='string'&&v.$dbexReal.trim()&&Number.isFinite(Number(v.$dbexReal)))return Number(v.$dbexReal)
  if(typeof v.$dbexBinary==='string')return Buffer.from(canonicalBinary(v.$dbexBinary),'base64')
 }
 throw invalid()
}
export function sqlFileRow(columns:string[],row:unknown[]):Record<string,unknown>{
 if(row.length!==columns.length)throw invalid()
 return Object.fromEntries(columns.map((name,i)=>{const v=row[i];return [name,Buffer.isBuffer(v)||v instanceof Uint8Array?{$dbexBinary:Buffer.from(v).toString('base64')}:typeof v==='bigint'?{$dbexInteger:v.toString()}:typeof v==='number'&&Number.isFinite(v)&&Number.isInteger(v)&&!Number.isSafeInteger(v)?{$dbexReal:String(v)}:v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v)?v:(()=>{throw invalid()})()]}))
}

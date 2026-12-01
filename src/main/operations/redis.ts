import {redisKeyDefinition,redisRenameDefinition,redisMemberDefinition} from '../../shared/redis-design'
import {redisStringChange, type RedisBinaryPage} from '../../shared/redis-binary'
import {randomBytes} from 'node:crypto'
import type Redis from 'ioredis'
import type { Cluster } from 'ioredis'
import { TextDecoder } from 'node:util'
import type { OperationResult, RedisOperation } from '../../shared/types'
import { metric, metrics, redisTypeName, type ObjectInspection } from '../../shared/object-inspection'

type Client = Redis | Cluster
interface Context { writable: boolean; confirmed: boolean; signal?: AbortSignal }
const MAX_BYTES = 2 * 1024 * 1024
const MAX_STRING = 64 * 1024
const PAGE = 100
const READ_COMMANDS = new Set(['PING', 'TYPE', 'TTL', 'PTTL', 'EXISTS', 'STRLEN', 'HLEN', 'LLEN', 'SCARD', 'ZCARD', 'XLEN', 'GET', 'GETRANGE', 'LRANGE', 'ZRANGE', 'SCAN', 'HSCAN', 'SSCAN', 'ZSCAN', 'XRANGE'])
const MUTATIONS: Record<string, Set<string>> = {
  string: new Set(['APPEND', 'INCRBY', 'DECRBY', 'SETRANGE']),
  hash: new Set(['HSET', 'HDEL', 'HINCRBY']),
  list: new Set(['LPUSH', 'RPUSH', 'LSET', 'LREM', 'LTRIM', 'LPOP', 'RPOP']),
  set: new Set(['SADD', 'SREM']),
  zset: new Set(['ZADD', 'ZREM', 'ZINCRBY']),
  stream: new Set(['XADD', 'XDEL', 'XTRIM']),
}
const WRITE_COMMANDS = new Set(['SET', 'DEL', 'UNLINK', 'EXPIRE', 'PERSIST', ...Object.values(MUTATIONS).flatMap(x => [...x])])
export function redisCommandWrites(args: string[]): boolean { return !READ_COMMANDS.has(String(args?.[0] || '').toUpperCase()) }
function string(value: unknown, label: string, max = MAX_STRING): string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > max || value.includes('\0')) throw new Error(`${label}必须是限长 UTF-8 字符串`)
  return value
}
function key(value: unknown): string { return string(value, 'Key', 4096) }
function number(value: unknown, label: string, min: number, max: number): number {
  const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value
  if (!Number.isSafeInteger(n) || (n as number) < min || (n as number) > max) throw new Error(`${label}超出允许范围 ${min}–${max}`)
  return n as number
}
function cursor(value: unknown): string {
  const result = value === undefined ? '0' : String(value)
  if (!/^\d{1,20}$/.test(result) || BigInt(result) > 18446744073709551615n) throw new Error('SCAN 游标无效')
  return result
}
function result(rows: Record<string, string>[] = [], extra: Partial<OperationResult> = {}): OperationResult {
  let bytes = 0
  let truncated = Boolean(extra.truncated)
  const limited: Record<string, string>[] = []
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row))
    if (limited.length >= 500 || bytes + size > MAX_BYTES) { truncated = true; break }
    bytes += size; limited.push(row)
  }
  return { columns: [...new Set(limited.flatMap(r => Object.keys(r)))], rows: limited, ...extra, redisRowTypes: extra.redisRowTypes?.slice(0, limited.length), truncated }
}
/** COUNT is a hint and a native SCAN batch can exceed either response limit.
 * Replay its cursor with an in-batch offset until every returned row is shown;
 * no unbounded overflow buffer is retained. Like SCAN, this is not a snapshot
 * when the collection changes between requests. */
function scanContinuation(visible:OperationResult,current:string,next:string,start:number,total:number):OperationResult{
  const consumed=start+visible.rows.length
  if(consumed<total){
    if(!visible.rows.length)throw Error('REDIS_RESULT_LIMIT: 单个成员超过响应大小上限')
    return {...visible,nextCursor:current,nextOffset:consumed}
  }
  return {...visible,nextCursor:next==='0'?undefined:next,nextOffset:undefined}
}
function display(value: unknown): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return (s || 'null').slice(0, MAX_STRING)
}
function writable(ctx: Context): void {
  if (!ctx.writable || !ctx.confirmed) throw new Error('WRITE_CONFIRMATION_REQUIRED: 请先解锁写入并确认本次操作')
}
function args(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 202 || input.some(x => typeof x !== 'string' || Buffer.byteLength(x) > MAX_STRING)) throw new Error('命令参数最多202项，每项不超过64 KiB')
  if (Buffer.byteLength(JSON.stringify(input)) > 1024 * 1024) throw new Error('命令参数总量不能超过1 MiB')
  return input
}
function fields(values: string[], start: number): void { if (values.length < start + 2 || (values.length - start) % 2 !== 0) throw new Error('需要完整的字段/值参数对') }
/** Validate the complete command, not just the verb; prohibit server/admin/script/blocking commands. */
export function validateRedisCommand(input: unknown): string[] {
  const parts = args(input)
  if (!parts.length) throw new Error('请输入 Redis 命令')
  const command = parts[0].toUpperCase()
  if (!READ_COMMANDS.has(command) && !WRITE_COMMANDS.has(command)) throw new Error('命令未开放：不支持管理、脚本、订阅、阻塞、多命令事务或全量读取命令')
  const p = parts.slice(1)
  if (command === 'PING') { if (p.length > 1) throw new Error('PING 参数错误'); return [command, ...p] }
  if (['SCAN', 'HSCAN', 'SSCAN', 'ZSCAN'].includes(command)) {
    if (command !== 'SCAN') key(p[0])
    const index = command === 'SCAN' ? 0 : 1
    cursor(p[index])
    const options = p.slice(index + 1)
    if (options.length % 2) throw new Error('SCAN 参数错误')
    const seen = new Set<string>()
    for (let i = 0; i < options.length; i += 2) {
      const name = options[i].toUpperCase()
      if (!['MATCH', 'COUNT'].includes(name) || seen.has(name)) throw new Error('SCAN 仅支持单个 MATCH / COUNT')
      seen.add(name)
      if (name === 'COUNT') number(options[i + 1], 'COUNT', 1, PAGE)
      else string(options[i + 1], 'MATCH', 1024)
    }
    return [command, ...p, ...(seen.has('COUNT') ? [] : ['COUNT', String(PAGE)])]
  }
  key(p[0])
  if (['TYPE', 'TTL', 'PTTL', 'STRLEN', 'HLEN', 'LLEN', 'SCARD', 'ZCARD', 'XLEN', 'GET', 'PERSIST'].includes(command) && p.length !== 1) throw new Error('命令只接收一个 Key')
  if (['EXISTS', 'DEL', 'UNLINK'].includes(command)) { if (p.length < 1 || p.length > 100) throw new Error('最多操作100个明确 Key'); p.forEach(key) }
  if (['GETRANGE', 'LRANGE', 'ZRANGE'].includes(command)) {
    if (p.length !== 3 && !(command === 'ZRANGE' && p.length === 4 && p[3].toUpperCase() === 'WITHSCORES')) throw new Error('范围命令参数错误')
    const start = number(p[1], '起始位置', 0, 1000000000)
    const end = number(p[2], '结束位置', start, start + (command === 'GETRANGE' ? MAX_STRING : PAGE) - 1)
    if (end < start) throw new Error('范围无效')
  }
  if (command === 'XRANGE') {
    if (p.length < 3 || p.length > 5 || (p.length === 5 && p[3].toUpperCase() !== 'COUNT')) throw new Error('XRANGE 格式为 key start end [COUNT n]')
    if (p.length === 4) throw new Error('XRANGE 参数错误')
    if (p.length === 5) number(p[4], 'COUNT', 1, PAGE)
    else return [command, ...p, 'COUNT', String(PAGE)]
  }
  if (command === 'SET') {
    if (p.length !== 2) throw new Error('命令台 SET 仅支持 key value；TTL 请使用专用面板')
    string(p[1], 'Value')
  }
  if (command === 'EXPIRE') { if (p.length !== 2) throw new Error('EXPIRE 参数错误'); number(p[1], 'TTL', 1, 2147483647) }
  if (['APPEND', 'INCRBY', 'DECRBY', 'HDEL', 'LPUSH', 'RPUSH', 'SADD', 'SREM', 'ZREM', 'XDEL'].includes(command) && p.length < 2) throw new Error('命令缺少参数')
  if (['INCRBY', 'DECRBY'].includes(command)) { if (p.length !== 2) throw new Error('整数变更参数错误'); if (!/^-?\d{1,19}$/.test(p[1])) throw new Error('请输入64位整数文本') }
  if (command === 'HSET') fields(p, 1)
  if (command === 'ZADD') { fields(p, 1); for (let i = 1; i < p.length; i += 2) if (!Number.isFinite(Number(p[i]))) throw new Error('ZADD score必须是数值') }
  if (command === 'XADD') { if (p[1] !== '*' && !/^\d+-\d+$/.test(p[1])) throw new Error('XADD 需要消息 ID 或 *'); fields(p, 2) }
  if (['HINCRBY', 'LSET', 'LREM', 'LTRIM', 'ZINCRBY', 'SETRANGE'].includes(command) && p.length !== 3) throw new Error('命令参数数量错误')
  if (command === 'SETRANGE') number(p[1], '偏移', 0, MAX_STRING)
  if (command === 'LSET') number(p[1], '索引', -1000000000, 1000000000)
  if (command === 'LREM') number(p[1], '数量', -1000, 1000)
  if (command === 'LTRIM') { number(p[1], '起始', -1000000000, 1000000000); number(p[2], '结束', -1000000000, 1000000000) }
  if (command === 'XTRIM' && (p.length !== 3 || p[1].toUpperCase() !== 'MAXLEN')) throw new Error('XTRIM仅支持 key MAXLEN n')
  if (command === 'XTRIM') number(p[2], 'MAXLEN', 0, 1000000000)
  if (['LPOP', 'RPOP'].includes(command)) { if (p.length > 2) throw new Error('POP参数错误'); if (p.length === 2) number(p[1], 'COUNT', 1, PAGE) }
  return [command, ...p]
}
export class RedisOperations {
  constructor(private readonly client: Client) {}
  private nodes(): Redis[] { return 'nodes' in this.client ? this.client.nodes('master') : [this.client] }
  private node(id?: string): Redis {
    const nodes = this.nodes()
    const selected = id ? nodes.find(x => `${x.options.host}:${x.options.port}` === id) : nodes[0]
    if (!selected) throw new Error('Redis节点不可用，请刷新拓扑')
    return selected
  }
  async execute(operation: RedisOperation, ctx: Context): Promise<OperationResult> {
    if (ctx.signal?.aborted) throw new Error('操作已取消')
    const started = performance.now()
    const output = await this.run(operation, ctx)
    return { ...output, durationMs: Math.round(performance.now() - started) }
  }
  private async run(op: RedisOperation, ctx: Context): Promise<OperationResult> {
    switch (op.action) {
      case 'redis.nodes': return result(this.nodes().map(x => ({ id: `${x.options.host}:${x.options.port}`, host: x.options.host || '', port: String(x.options.port), role: 'master', status: x.status })))
      case 'redis.scan': {
        const client = this.node(op.node)
        const pattern = op.pattern === undefined ? '*' : string(op.pattern, 'Key匹配', 1024)
        const [nextBuffer, encodedKeys] = await client.scanBuffer(cursor(op.cursor), 'MATCH', pattern, 'COUNT', PAGE)
        const next = nextBuffer.toString('ascii')
        const keys: string[] = []
        let skippedKeys = 0
        for (const bytes of encodedKeys) {
          try {
            const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
            key(decoded)
            keys.push(decoded)
          } catch { skippedKeys++ }
        }
        const unique = [...new Set(keys)]
        // SCAN COUNT is a hint. A large compact result is shown in a bounded page.
        const visible = unique.slice(0, 500)
        const rows: Record<string, string>[] = []
        for (let i = 0; i < visible.length; i += 20) {
          const chunk = await Promise.all(visible.slice(i, i + 20).map(async item => {
            const [type, ttl] = await Promise.all([client.type(item), client.ttl(item)])
            return { key: item, type, ttl: String(ttl) }
          }))
          rows.push(...chunk)
        }
        return result(rows, { redisRowTypes: rows.map(row => redisTypeName(row.type)), nextCursor: next === '0' ? undefined : next, truncated: unique.length > 500, message: `${unique.length > 500 ? 'SCAN 单次返回超过500项，已截断；请缩小匹配条件后重查' : `节点 ${client.options.host}:${client.options.port}；SCAN 可能重复或暂时返回空页`}${skippedKeys ? `；跳过 ${skippedKeys} 个非UTF-8、含NUL或超长Key，防止错误解码后操作另一Key` : ''}` })
      }
      case 'redis.inspect': {
        const name = key(op.key)
        const [type, ttl] = await Promise.all([this.client.type(name), this.client.ttl(name)])
        const inspection: ObjectInspection = { kind: 'key', metrics: metrics(metric('类型', type), metric('TTL（秒）', ttl)), definitionNote: 'Redis 没有 DDL；以下是只读 Key 检查命令，不是数据备份。' }
        const commands: Record<string, string> = { string: 'STRLEN', hash: 'HLEN', list: 'LLEN', set: 'SCARD', zset: 'ZCARD', stream: 'XLEN' }
        const command = Object.hasOwn(commands, type) ? commands[type] : undefined
        if (command) {
          try { inspection.metrics.push(...metrics(metric(type === 'string' ? '数据大小' : '元素数量', await this.client.call(command, name), type === 'string' ? 'bytes' : undefined))) } catch { inspection.infoNote = '部分元数据不可用或无读取权限。' }
        }
        if (type !== 'none') {
          try { inspection.metrics.push(...metrics(metric('内存占用', await this.client.call('MEMORY', 'USAGE', name, 'SAMPLES', '5'), 'bytes'))) } catch { inspection.infoNote = '部分元数据不可用或无读取权限。' }
          try { inspection.metrics.push(...metrics(metric('内部编码', await this.client.call('OBJECT', 'ENCODING', name)))) } catch { inspection.infoNote = '部分元数据不可用或无读取权限。' }
        }
        // JSON argv form is exact even for whitespace, quotes and unusual key names.
        inspection.definition = [['TYPE', name], ['TTL', name], ...(command ? [[command, name]] : []), ['MEMORY', 'USAGE', name, 'SAMPLES', '5'], ['OBJECT', 'ENCODING', name]].map(args => JSON.stringify(args)).join('\n')
        return { columns: [], rows: [], inspection }
      }
      case 'redis.get': {
        const data = await this.get(key(op.key), op.cursor, op.offset)
        return { ...data, redisRowTypes: data.rows.map(() => redisTypeName(data.redisType)) }
      }
      case 'redis.getBinary': return this.getBinary(key(op.key),op.cursor,op.offset,op.pattern)
      case 'redis.setBinary': {
        writable(ctx)
        const change=redisStringChange(op.key,op.value,op.expected)
        const script="local k=KEYS[1]; if redis.call('TYPE',k).ok~='string' or redis.call('STRLEN',k)~=tonumber(ARGV[1]) then return 0 end; local n=tonumber(ARGV[2]); local old=ARGV[3]; if redis.call('GETRANGE',k,n,n+#old-1)~=old then return 0 end; if ARGV[5]=='whole' then redis.call('SET',k,ARGV[4],'KEEPTTL') else redis.call('SETRANGE',k,n,ARGV[4]) end; return 1"
        const changed=await this.client.eval(script,1,change.key,String(change.length),String(change.offset),Buffer.from(change.expected,'base64'),Buffer.from(change.value,'base64'),change.whole?'whole':'range')
        if(changed!==1)throw Error('CONFLICT: Key或成员已存在、已删除或值已变化，请刷新后重试')
        return result([],{affectedRows:1,message:'String 已保存'})
      }
      case 'redis.createKey':{
        writable(ctx)
        const input=redisKeyDefinition(op.definition)
        key(input.key)
        const nativeArgs=input.args.map((value,index)=>input.binaryArguments?.includes(index)?Buffer.from(value,'base64'):value)
        // Existence check + native initial value + expiration is atomic.
        // A static application-owned script is used, not arbitrary user Lua.
        const script="if redis.call('EXISTS',KEYS[1])~=0 then return 0 end; local c=ARGV[1]; if c=='SET' then redis.call(c,KEYS[1],ARGV[3]) elseif c=='XADD' then local p={KEYS[1]}; for i=3,#ARGV do p[#p+1]=ARGV[i] end; redis.call(c,unpack(p)) else local stride=c=='HSET' or c=='ZADD'; for i=3,#ARGV,(stride and 2 or 1) do local r; if stride then r=redis.pcall(c,KEYS[1],ARGV[i],ARGV[i+1]) else r=redis.pcall(c,KEYS[1],ARGV[i]) end; if type(r)=='table' and r.err then return -2 end end end; if tonumber(ARGV[2])>0 then local e=redis.pcall('EXPIRE',KEYS[1],ARGV[2]); if type(e)=='table' and e.err then return -1 end end; return 1"
        const resultValue=await this.client.eval(script,1,input.key,input.command,String(input.ttl),...nativeArgs)
        if(resultValue===-1)throw Error('PARTIAL_WRITE: Key 已创建，但 TTL 设置失败，请刷新核对')
        if(resultValue===-2)throw Error('PARTIAL_WRITE: 部分成员可能已写入，请刷新核对')
        if(resultValue!==1)throw Error('CONFLICT: Key已存在、已删除或值已被修改，请刷新后重试')
        return result([],{affectedRows:1,message:'Key 已创建'})
      }
      case 'redis.designKey':{
        writable(ctx)
        const input=redisRenameDefinition(op.key,op.next,op.type,op.ttl)
        // RENAMENX preserves data and expiry, and never overwrites a target.
        // Cluster rejects cross-slot rename, rather than emulating it by
        // a non-atomic cross-node copy/delete.
        const script="local t=redis.call('TYPE',KEYS[1]).ok; if t~=ARGV[1] then return 0 end; local k=KEYS[1]; if KEYS[1]~=KEYS[2] then if redis.call('RENAMENX',KEYS[1],KEYS[2])~=1 then return 0 end; k=KEYS[2] end; local e=0; if ARGV[2]=='-1' then e=redis.pcall('PERSIST',k) elseif ARGV[2]~='keep' then e=redis.pcall('EXPIRE',k,ARGV[2]) end; if type(e)=='table' and e.err then return KEYS[1]~=KEYS[2] and -1 or -2 end; return 1"
        const changed=await this.client.eval(script,2,input.source,input.target,input.type,input.ttl===undefined?'keep':String(input.ttl))
        if(changed===-1)throw Error('PARTIAL_WRITE: Key 已重命名，但 TTL 设置失败，请刷新核对')
        if(changed===-2)throw Error('OBJECT_DESIGN: TTL 设置失败')
        if(changed!==1)throw Error('CONFLICT: Key已存在、已删除或值已被修改，请刷新后重试')
        return result([],{affectedRows:1,message:'Key 属性已保存'})
      }
      case 'redis.editMember':{
        writable(ctx)
        const edit=redisMemberDefinition(op.edit)
        key(edit.key)
        const nativeArgs=edit.args.map((value,index)=>edit.binaryArguments?.includes(index)?Buffer.from(value,'base64'):value)
        // Fixed, byte-preserving scripts compare the exact observed value in
        // the same atomic operation. Type checks prevent expired-key revival.
        const script=`
local k=KEYS[1]; local t=ARGV[1]; local m=ARGV[2]; local pos=ARGV[3]; local len=ARGV[4]; local marker=ARGV[5];
if redis.call('TYPE',k).ok~=t then return 0 end
local a={}; for i=6,#ARGV do a[#a+1]=ARGV[i] end
local function permitted(c,...) if redis.acl_check_cmd and not redis.acl_check_cmd(c,...) then error('NOPERM: Redis member change is not permitted') end end
local function restore(index,value) local r=redis.pcall('LSET',k,index,value); if type(r)=='table' and r.err then error('PARTIAL_WRITE: List marker could not be restored; reload the key') end end
if m=='add' then
 if t=='hash' then return redis.call('HSETNX',k,a[1],a[2])
 elseif t=='zset' then return redis.call('ZADD',k,'NX',a[1],a[2])
 elseif t=='set' then return redis.call('SADD',k,a[1])
 elseif t=='stream' then redis.call('XADD',k,'*',unpack(a)); return 1
 elseif t=='list' then
  if pos=='before' or pos=='after' then
   local index=tonumber(a[1]); if redis.call('LLEN',k)~=tonumber(len) or redis.call('LINDEX',k,index)~=a[2] then return 0 end
   if redis.call('LPOS',k,marker)~=false then return 0 end
   permitted('LSET',k,index,marker); permitted('LINSERT',k,pos=='before' and 'BEFORE' or 'AFTER',marker,a[3])
   redis.call('LSET',k,index,marker)
   local r=redis.pcall('LINSERT',k,pos=='before' and 'BEFORE' or 'AFTER',marker,a[3])
   if type(r)=='table' and r.err then restore(index,a[2]); return redis.error_reply(r.err) end
   restore(index+(pos=='before' and 1 or 0),a[2]); return 1
  end
  redis.call(pos=='prepend' and 'LPUSH' or 'RPUSH',k,a[1]); return 1
 end
elseif t=='hash' then
 if redis.call('HGET',k,a[1])~=a[2] then return 0 end
 if m=='delete' then return redis.call('HDEL',k,a[1]) end
 if a[4] and a[4]~=a[1] then
  if redis.call('HEXISTS',k,a[4])~=0 then return 0 end
  permitted('HSET',k,a[4],a[3]); permitted('HDEL',k,a[1]); redis.call('HSET',k,a[4],a[3]); redis.call('HDEL',k,a[1]); return 1
 end
 redis.call('HSET',k,a[1],a[3]); return 1
elseif t=='list' then
 local index=tonumber(a[1]); if redis.call('LINDEX',k,index)~=a[2] or len~='none' and redis.call('LLEN',k)~=tonumber(len) then return 0 end
 if m=='delete' then
  if redis.call('LPOS',k,marker)~=false then return 0 end
  permitted('LSET',k,index,marker); permitted('LREM',k,1,marker); redis.call('LSET',k,index,marker)
  local r=redis.pcall('LREM',k,1,marker)
  if type(r)=='table' and r.err then restore(index,a[2]); return redis.error_reply(r.err) end
  return r
 end
 redis.call('LSET',k,index,a[3]); return 1
elseif t=='zset' then
 if redis.call('ZSCORE',k,a[1])~=a[2] then return 0 end
 if m=='delete' then return redis.call('ZREM',k,a[1]) end
 if a[4] and a[4]~=a[1] then
  if redis.call('ZSCORE',k,a[4])~=false then return 0 end
  permitted('ZADD',k,a[3],a[4]); permitted('ZREM',k,a[1]); redis.call('ZADD',k,a[3],a[4]); redis.call('ZREM',k,a[1]); return 1
 end
 redis.call('ZADD',k,a[3],a[1]); return 1
elseif t=='set' then
 if redis.call('SISMEMBER',k,a[1])~=1 then return 0 end
 if m=='delete' then return redis.call('SREM',k,a[1]) end
 if a[1]==a[2] then return 1 end
 if redis.call('SISMEMBER',k,a[2])~=0 then return 0 end
 permitted('SADD',k,a[2]); permitted('SREM',k,a[1]); redis.call('SADD',k,a[2]); redis.call('SREM',k,a[1]); return 1
elseif t=='stream' and m=='delete' then
 if #a>1 then
  local entry=redis.call('XRANGE',k,a[1],a[1],'COUNT',1)
  if #entry~=1 or #entry[1][2]~=#a-1 then return 0 end
  for i=2,#a do if entry[1][2][i-1]~=a[i] then return 0 end end
 end
 return redis.call('XDEL',k,a[1])
end
return 0`
        const changed=await this.client.eval(script,1,edit.key,edit.type,edit.mode,edit.position,edit.expectedLength===undefined?'none':String(edit.expectedLength),Buffer.concat([Buffer.from([0]),Buffer.from('DBEX:'),randomBytes(24)]),...nativeArgs)
        if(changed!==1)throw Error('CONFLICT: Key或成员已存在、已删除或值已变化，请刷新后重试')
        return result([],{affectedRows:1,message:'Key 成员已保存'})
      }
      case 'redis.set': {
        writable(ctx)
        const name = key(op.key); const value = string(op.value, 'Value')
        const ttl = op.ttl === undefined ? -1 : number(op.ttl, 'TTL', -1, 2147483647)
        if (ttl === 0) throw new Error('TTL必须大于0或为-1（永久）')
        if (op.expected !== undefined) string(op.expected, '原Value')
        const script = `local old=redis.call('GET',KEYS[1]); if ARGV[1]=='new' then if old~=false then return 0 end else if old~=ARGV[2] then return 0 end end; redis.call('SET',KEYS[1],ARGV[3],'KEEPTTL'); if ARGV[4]=='clear' then redis.call('PERSIST',KEYS[1]) elseif ARGV[4]~='keep' then redis.call('EXPIRE',KEYS[1],tonumber(ARGV[4])) end; return 1`
        const expiry = op.ttl === undefined ? 'keep' : ttl === -1 ? 'clear' : String(ttl)
        const changed = await this.client.eval(script, 1, name, op.expected === undefined ? 'new' : 'update', op.expected || '', value, expiry)
        if (changed !== 1) throw new Error('CONFLICT: Key已存在、已删除或值已被修改，请刷新后重试')
        return result([], { affectedRows: 1, message: 'String 已保存' })
      }
      case 'redis.mutate': {
        writable(ctx)
        const name = key(op.key)
        const command = string(op.command, '命令', 24).toUpperCase()
        if (!MUTATIONS[op.type]?.has(command)) throw new Error('此数据类型不支持该变更命令')
        const input = validateRedisCommand([command, name, ...args(op.args)])
        const actual = await this.client.type(name)
        if (actual !== 'none' && actual !== op.type) throw new Error('Key类型已改变，请刷新')
        return this.reply(await this.call(input), true)
      }
      case 'redis.ttl': {
        writable(ctx); const name = key(op.key); const ttl = number(op.ttl, 'TTL', -1, 2147483647)
        if (ttl === 0) throw new Error('删除Key请使用删除操作；TTL必须大于0或为-1')
        const changed = ttl === -1 ? await this.client.persist(name) : await this.client.expire(name, ttl)
        return result([], { affectedRows: changed, message: changed ? 'TTL已更新' : 'Key不存在或TTL未变化' })
      }
      case 'redis.delete': {
        writable(ctx)
        if (!Array.isArray(op.keys) || !op.keys.length || op.keys.length > 100) throw new Error('每次最多删除100个明确选择的Key')
        const keys = [...new Set(op.keys.map(key))]
        // Per-key routing works across Redis Cluster slots; never issue cross-slot DEL.
        let count = 0
        try { for (const item of keys) { if (ctx.signal?.aborted) throw new Error('cancelled'); count += await this.client.unlink(item) } }
        catch { throw new Error(`PARTIAL_WRITE: 已确认删除 ${count} 个Key；后续操作失败或结果未知，请刷新核对。批量删除不是跨Key事务`) }
        return result([], { affectedRows: count, message: `已删除 ${count} 个Key` })
      }
      case 'redis.command': {
        const input = validateRedisCommand(op.args)
        if (redisCommandWrites(input)) writable(ctx)
        if (input[0] === 'GET') return this.get(input[1])
        if (input[0] === 'SCAN') {
          const p = input.slice(2); const at = p.findIndex(x => x.toUpperCase() === 'MATCH')
          return this.run({ action: 'redis.scan', cursor: input[1], pattern: at >= 0 ? p[at + 1] : '*' }, ctx)
        }
        if (['DEL', 'UNLINK', 'EXISTS'].includes(input[0])) {
          let count = 0
          try { for (const item of input.slice(1)) { if (ctx.signal?.aborted) throw new Error('cancelled'); count += Number(await this.client.call(input[0], item)) } }
          catch { if (input[0] === 'EXISTS') throw new Error('DATABASE_ERROR: Key存在性查询失败'); throw new Error(`PARTIAL_WRITE: 已确认删除 ${count} 个Key，后续结果未知，请刷新核对`) }
          return this.reply(count, redisCommandWrites(input))
        }
        return this.reply(await this.call(input), redisCommandWrites(input))
      }
      default: throw new Error('未知 Redis 操作')
    }
  }
  private call(parts: string[]): Promise<unknown> { return this.client.call(parts[0], ...parts.slice(1)) }
  private reply(value: unknown, write = false): OperationResult {
    const values = Array.isArray(value) ? value : [value]
    return result(values.slice(0, 500).map((item, index) => ({ index: String(index), value: display(item) })), { truncated: values.length > 500 || values.some(x => Buffer.byteLength(typeof x === 'string' ? x : JSON.stringify(x) || '') > MAX_STRING), message: write ? '命令已执行' : undefined })
  }
  private async getBinary(name: string, scanCursor?: string, offset = 0, pattern?: string): Promise<OperationResult> {
    const [type, ttl] = await Promise.all([this.client.type(name),this.client.ttl(name)])
    const meta={redisType:type,ttl}
    const page:RedisBinaryPage={encoding:'base64',rows:[],rowTruncated:[]}
    const byte=(value:Buffer,row:number)=>{if(value.length>MAX_STRING&&!page.rowTruncated.includes(row))page.rowTruncated.push(row);return value.subarray(0,MAX_STRING).toString('base64')}
    const finish=(extra:Partial<OperationResult>={})=>{
      const visible=result(page.rows,{...meta,...extra})
      page.rows=page.rows.slice(0,visible.rows.length)
      page.rowTruncated=page.rowTruncated.filter(i=>i<page.rows.length)
      return {...visible,redisBinary:page}
    }
    if(type==='none')return finish({message:'Key不存在或已过期'})
    if(type==='string'){
      const start=number(offset,'偏移',0,536870911),length=await this.client.strlen(name)
      const bytes=await this.client.getrangeBuffer(name,start,start+MAX_STRING-1)
      page.value=bytes.toString('base64');page.offset=start
      return finish({length,value:page.value,nextOffset:start+bytes.length<length?start+bytes.length:undefined})
    }
    if(['hash','set','zset'].includes(type)){
      const match=pattern===undefined||pattern===''?'*':string(pattern,'MATCH',1024)
      const command=type==='hash'?'HSCAN':type==='set'?'SSCAN':'ZSCAN'
      const current=cursor(scanCursor),start=number(offset,'偏移',0,Number.MAX_SAFE_INTEGER),stride=type==='set'?1:2
      const [next,values]=await this.client.callBuffer(command,name,current,'MATCH',match,'COUNT',PAGE) as [Buffer,Buffer[]]
      for(let i=start*stride;i<Math.min(values.length,(start+500)*stride);i+=stride){
        const row=page.rows.length
        page.rows.push(type==='hash'?{field:byte(values[i],row),value:byte(values[i+1],row)}:type==='set'?{member:byte(values[i],row)}:{member:byte(values[i],row),score:values[i+1].toString('ascii')})
      }
      const length=type==='hash'?await this.client.hlen(name):type==='set'?await this.client.scard(name):await this.client.zcard(name)
      return scanContinuation(finish({length,truncated:values.length/stride-start>500}),current,next.toString('ascii'),start,values.length/stride)
    }
    if(type==='list'){
      const start=number(offset,'偏移',0,Number.MAX_SAFE_INTEGER)
      const values=await this.client.lrangeBuffer(name,start,start+PAGE-1),length=await this.client.llen(name)
      page.rows=values.map((value,i)=>({index:String(start+i),value:byte(value,i)}))
      const visible=finish({length}),delivered=visible.rows.length
      return {...visible,nextOffset:delivered&&start+delivered<length?start+delivered:undefined}
    }
    if(type==='stream'){
      const start=scanCursor?string(scanCursor,'Stream ID',64):'-'
      if(start!=='-'&&!/^\(\d+-\d+$/.test(start))throw Error('Stream游标无效')
      const entries=await this.client.xrangeBuffer(name,start,'+','COUNT',PAGE+1)
      page.rows=entries.slice(0,PAGE).map(([id,values],index)=>{
        const encoded=values.map(value=>byte(value,index))
        // A complete entry is the CAS original for deletion. Keep oversized
        // entries inspection-only even when individual fields fit the page.
        if(Buffer.byteLength(JSON.stringify(encoded))>MAX_STRING&&!page.rowTruncated.includes(index))page.rowTruncated.push(index)
        return {id:id.toString('ascii'),fields:JSON.stringify(encoded).slice(0,MAX_STRING)}
      })
      const visible=finish({length:await this.client.xlen(name)}),delivered=visible.rows.length
      return {...visible,nextCursor:delivered&&entries.length>delivered?`(${visible.rows[delivered-1].id}`:undefined}
    }
    return finish({message:'此Redis模块数据类型暂不支持编辑'})
  }
  private async get(name: string, scanCursor?: string, offset = 0): Promise<OperationResult> {
    const [type, ttl] = await Promise.all([this.client.type(name), this.client.ttl(name)])
    const meta = { redisType: type, ttl }
    if (type === 'none') return result([], { ...meta, message: 'Key不存在或已过期' })
    if (type === 'string') {
      const length = await this.client.strlen(name)
      const buffer = await this.client.getrangeBuffer(name, 0, MAX_STRING - 1)
      let value: string; let binary = false
      try { value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer) } catch { value = buffer.toString('base64'); binary = true }
      return result([{ key: name, type, ttl: String(ttl), bytes: String(length) }], { ...meta, length, value, truncated: length > MAX_STRING || binary, message: binary ? '二进制内容以Base64预览，文本编辑已禁用' : length > MAX_STRING ? '仅预览前64 KiB；禁止用截断值覆盖原值' : undefined })
    }
    let rows: Record<string, string>[] = []; let length: number | undefined
    if (['hash', 'set', 'zset'].includes(type)) {
      const current=cursor(scanCursor),start=number(offset,'偏移',0,Number.MAX_SAFE_INTEGER),stride=type==='set'?1:2
      const [next, values] = await this.client.call(`${type === 'hash' ? 'H' : type === 'set' ? 'S' : 'Z'}SCAN`, name, current, 'COUNT', PAGE) as [string, string[]]
      const valuesPage=values.slice(start*stride,(start+500)*stride)
      if (type === 'set') rows = valuesPage.map(value => ({ member: display(value) }))
      else for (let i = 0; i < valuesPage.length; i += 2) rows.push(type === 'hash' ? { field: display(valuesPage[i]), value: display(valuesPage[i + 1]) } : { member: display(valuesPage[i]), score: valuesPage[i + 1] })
      length = type === 'hash' ? await this.client.hlen(name) : type === 'set' ? await this.client.scard(name) : await this.client.zcard(name)
      const visible=result(rows,{...meta,length,truncated:valuesPage.some(v=>Buffer.byteLength(v)>MAX_STRING)||values.length/stride-start>500})
      return scanContinuation(visible,current,next,start,values.length/stride)
    }
    if (type === 'list') {
      const start = number(offset, '偏移', 0, 1000000000)
      const values = await this.client.lrange(name, start, start + PAGE - 1)
      length = await this.client.llen(name)
      rows = values.map((value, i) => ({ index: String(start + i), value: display(value) }))
      const visible=result(rows,{...meta,length,truncated:values.some(v=>Buffer.byteLength(v)>MAX_STRING)}),delivered=visible.rows.length
      return {...visible,nextOffset:delivered&&start+delivered<length?start+delivered:undefined}
    }
    if (type === 'stream') {
      const start = scanCursor ? string(scanCursor, 'Stream ID', 64) : '-'
      if (start !== '-' && !/^\(\d+-\d+$/.test(start)) throw new Error('Stream游标无效')
      const entries = await this.client.xrange(name, start, '+', 'COUNT', PAGE + 1)
      const page = entries.slice(0, PAGE)
      rows = page.map(([id, values]) => ({ id, fields: display(values) }))
      length = await this.client.xlen(name)
      const visible=result(rows,{...meta,length,truncated:page.some(([, value])=>Buffer.byteLength(JSON.stringify(value))>MAX_STRING)}),delivered=visible.rows.length
      return {...visible,nextCursor:delivered&&entries.length>delivered?`(${visible.rows[delivered-1].id}`:undefined}
    }
    return result([], { ...meta, message: '此Redis模块数据类型暂不支持编辑' })
  }
}

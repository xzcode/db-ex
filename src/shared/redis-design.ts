import type { RedisValueType } from './types'
import { redisBytes, redisEncode, type RedisByteEncoding } from './redis-binary'
export interface RedisDesignRow { field: string; value: string; score: string }
export interface RedisCreateDraft { key: string; type: RedisValueType; ttl: number; value: string; rows: RedisDesignRow[]; encoding?: RedisByteEncoding }
export const redisTypes: RedisValueType[] = ['string', 'hash', 'list', 'set', 'zset', 'stream']
const fail = () => Error('OBJECT_DESIGN: Key 定义无效')
const text = (v: unknown, max: number, empty = true) => { if (typeof v !== 'string' || v.length > max || v.includes('\0') || !empty && !v.length) throw fail(); return v }
const encoding = (v: unknown): RedisByteEncoding => { if (v === undefined) return 'utf8'; if (!['utf8', 'hex', 'base64'].includes(String(v))) throw fail(); return v as RedisByteEncoding }
const byteValue = (value: unknown, format: RedisByteEncoding) => { if (typeof value !== 'string' || value.length > 2 * 1024 * 1024) throw fail(); const bytes = redisBytes({ encoding: format, value }); if (bytes.length > 1024 * 1024) throw fail(); return redisEncode(bytes, 'base64') }
export function redisKeyDefinition(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail()
  const v = input as RedisCreateDraft, key = text(v.key, 4096, false), format = encoding(v.encoding)
  if (!redisTypes.includes(v.type) || !Number.isSafeInteger(v.ttl) || v.ttl !== -1 && (v.ttl < 1 || v.ttl > 2147483647)) throw fail()
  const binaryArguments: number[] = []
  let command: string, args: string[] = []
  const put = (value: unknown) => { if (v.encoding === undefined) args.push(text(value, 65536)); else { binaryArguments.push(args.length); args.push(byteValue(value, format)) } }
  if (v.type === 'string') { command = 'SET'; put(v.value) }
  else {
    if (!Array.isArray(v.rows) || !v.rows.length) throw fail()
    const identities = new Set<string>()
    for (const row of v.rows) {
      if (!row || typeof row !== 'object') throw fail()
      const identity = byteValue(v.type === 'hash' || v.type === 'stream' ? row.field : row.value, format)
      if (['hash', 'stream', 'zset'].includes(v.type) && identities.has(identity)) throw fail()
      identities.add(identity)
    }
    if (v.type === 'hash' || v.type === 'stream') {
      command = v.type === 'hash' ? 'HSET' : 'XADD'
      if (v.type === 'stream') args.push('*')
      v.rows.forEach(r => { put(r.field); put(r.value) })
    } else if (v.type === 'zset') {
      command = 'ZADD'
      v.rows.forEach(r => { const score = text(r.score, 80); if (!score || !Number.isFinite(Number(score))) throw fail(); args.push(score); put(r.value) })
    } else { command = v.type === 'list' ? 'RPUSH' : 'SADD'; v.rows.forEach(r => put(r.value)) }
  }
  if (new TextEncoder().encode(JSON.stringify(args)).length > 1024 * 1024) throw fail()
  return { key, type: v.type, ttl: v.ttl, command, args, ...(v.encoding === undefined ? {} : { encoding: 'base64' as const, binaryArguments }) }
}
export function redisRenameDefinition(key: unknown, next: unknown, type: unknown, ttl?: unknown) {
  const source = text(key, 4096, false), target = text(next, 4096, false)
  if (!redisTypes.includes(type as RedisValueType) || ttl !== undefined && (!Number.isSafeInteger(ttl) || ttl !== -1 && ((ttl as number) < 1 || (ttl as number) > 2147483647))) throw fail()
  if (source === target && ttl === undefined) throw fail()
  return { source, target, type: type as RedisValueType, ttl: ttl as number | undefined }
}
export interface RedisMemberEdit {
  key: string; type: Exclude<RedisValueType, 'string'>; mode: 'add' | 'update' | 'delete'
  row: RedisDesignRow; rows?: RedisDesignRow[]; original?: Record<string, string>
  encoding?: RedisByteEncoding; originalEncoding?: RedisByteEncoding
  position?: 'prepend' | 'append' | 'before' | 'after'; expectedLength?: number; rename?: boolean
}
export function redisMemberDefinition(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail()
  const v = input as RedisMemberEdit, key = text(v.key, 4096, false), format = encoding(v.encoding), originalFormat = encoding(v.originalEncoding)
  if (!['hash', 'list', 'set', 'zset', 'stream'].includes(v.type) || !['add', 'update', 'delete'].includes(v.mode) || !v.row || typeof v.row !== 'object') throw fail()
  const advanced = v.encoding !== undefined || v.originalEncoding !== undefined
  const args: string[] = [], binaryArguments: number[] = []
  const put = (value: unknown, original = false) => {
    if (advanced) { binaryArguments.push(args.length); args.push(byteValue(value, original ? originalFormat : format)) }
    else { const s = text(value, 65536); if (original && s.includes('\ufffd')) throw fail(); args.push(s) }
  }
  const orig = (name: string, max = 65536) => text(v.original?.[name], max)
  const score = () => { const value = text(v.row.score, 80); if (!value || !Number.isFinite(Number(value))) throw fail(); return value }
  let position = v.position || 'append'
  if (!['prepend', 'append', 'before', 'after'].includes(position)) throw fail()
  if (v.expectedLength !== undefined && (!Number.isSafeInteger(v.expectedLength) || v.expectedLength < 0)) throw fail()
  if (v.mode === 'add') {
    if (v.type === 'hash') { put(v.row.field); put(v.row.value) }
    else if (v.type === 'stream') { const rows = v.rows || [v.row]; if (!rows.length) throw fail(); rows.forEach(r => { put(r.field); put(r.value) }) }
    else if (v.type === 'zset') { args.push(score()); put(v.row.value) }
    else if (v.type === 'list' && ['before', 'after'].includes(position)) {
      const index = orig('index', 30); if (!/^\d{1,10}$/.test(index) || v.expectedLength === undefined) throw fail()
      args.push(index); put(v.original?.value, true); put(v.row.value)
    } else put(v.row.value)
  } else if (v.type === 'hash') {
    put(v.original?.field, true); put(v.original?.value, true)
    if (v.mode === 'update') { put(v.row.value); if (v.rename) put(v.row.field) }
  } else if (v.type === 'list') {
    const index = orig('index', 30); if (!/^\d{1,10}$/.test(index) || v.mode === 'delete' && v.expectedLength === undefined) throw fail()
    args.push(index); put(v.original?.value, true)
    if (v.mode === 'update') put(v.row.value)
  } else if (v.type === 'set') {
    put(v.original?.member, true)
    if (v.mode === 'update') { if (!advanced) throw fail(); put(v.row.value) }
  } else if (v.type === 'zset') {
    put(v.original?.member, true); args.push(orig('score', 80))
    if (v.mode === 'update') { args.push(score()); if (v.rename) put(v.row.value) }
  } else {
    if (v.mode !== 'delete') throw fail()
    const id = orig('id', 64); if (!/^\d+-\d+$/.test(id)) throw fail(); args.push(id)
    if (advanced) {
      let fields: unknown
      try { fields = JSON.parse(orig('fields', 1024 * 1024)) } catch { throw fail() }
      if (!Array.isArray(fields) || !fields.length || fields.length % 2) throw fail()
      fields.forEach(field => put(field, true))
    }
  }
  if (new TextEncoder().encode(JSON.stringify(args)).length > 1024 * 1024) throw fail()
  return { key, type: v.type, mode: v.mode, args, position, expectedLength: v.expectedLength, ...(advanced ? { encoding: 'base64' as const, binaryArguments } : {}) }
}

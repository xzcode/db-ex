/** Exact byte transport for the Redis designer. No driver or Node dependencies. */
export type RedisByteEncoding = 'utf8' | 'hex' | 'base64'
export interface RedisByteInput { encoding: RedisByteEncoding; value: string }
export interface RedisStringOriginal { value: RedisByteInput; offset: number; length: number }
export interface RedisBinaryPage {
  encoding: 'base64'
  /** Byte-valued cells use canonical base64; index, score and stream ID remain text. */
  rows: Record<string, string>[]
  value?: string
  offset?: number
  rowTruncated: number[]
}
const error = () => Error('REDIS_BYTES: 字节编码无效，请检查 UTF-8、Hex 或 Base64 内容')
export function redisBytes(input: RedisByteInput): Uint8Array {
  if (!input || typeof input !== 'object' || typeof input.value !== 'string') throw error()
  const value = input.value
  if (input.encoding === 'utf8') {
    // Do not silently turn an unpaired UTF-16 surrogate into replacement bytes.
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) throw error()
    return new TextEncoder().encode(value)
  }
  if (input.encoding === 'hex') {
    const clean = value.replace(/\s/g, '')
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(clean)) throw error()
    return Uint8Array.from(clean.match(/../g) || [], pair => Number.parseInt(pair, 16))
  }
  if (input.encoding === 'base64') {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw error()
    let decoded: string
    try { decoded = atob(value) } catch { throw error() }
    if (btoa(decoded) !== value) throw error()
    return Uint8Array.from(decoded, ch => ch.charCodeAt(0))
  }
  throw error()
}
export function redisEncode(bytes: Uint8Array, encoding: RedisByteEncoding): string {
  if (encoding === 'utf8') {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { throw error() }
  }
  if (encoding === 'hex') return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
  if (encoding !== 'base64') throw error()
  let text = ''
  for (let start = 0; start < bytes.length; start += 8192) text += String.fromCharCode(...bytes.subarray(start, start + 8192))
  return btoa(text)
}
export function redisTranscode(value: string, from: RedisByteEncoding, to: RedisByteEncoding): string {
  return redisEncode(redisBytes({ encoding: from, value }), to)
}
export function redisStringChange(key: unknown, value: RedisByteInput, expected: RedisStringOriginal) {
  if (typeof key !== 'string' || !key || key.includes('\0') || new TextEncoder().encode(key).length > 4096 || !expected || !Number.isSafeInteger(expected.offset) || expected.offset < 0 || !Number.isSafeInteger(expected.length) || expected.length < 0) throw error()
  const next = redisBytes(value), previous = redisBytes(expected.value)
  // This is a page/IPC budget, not a maximum stored value size. Other pages
  // remain intact and can be edited independently.
  if (next.length > 1024 * 1024 || previous.length > 64 * 1024 || expected.offset + previous.length > expected.length) throw error()
  const whole = expected.offset === 0 && previous.length === expected.length
  if (!whole && (!previous.length || next.length !== previous.length)) throw Error('REDIS_BYTES: 分页编辑必须保持当前页的字节数')
  return { key, offset: expected.offset, length: expected.length, whole, value: redisEncode(next, 'base64'), expected: redisEncode(previous, 'base64'), bytes: next.length }
}

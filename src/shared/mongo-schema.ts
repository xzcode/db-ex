/** A visual editor for a JSON Schema subtree. The surrounding query validator and
 * every unedited keyword are kept intact; this is not a schema normalizer. */
export type MongoJson = null | boolean | number | string | MongoJson[] | MongoSchemaObject
export interface MongoSchemaObject { [key: string]: MongoJson }
export type MongoSchemaPath = (string | number)[]
export interface MongoSchemaLocation { path: MongoSchemaPath; label: string }
export interface MongoSchemaNode {
  path: MongoSchemaPath; label: string; depth: number; schema: MongoSchemaObject
  kind: 'root' | 'property' | 'items'; parentPath?: MongoSchemaPath; property?: string; required: boolean
}
export const mongoBsonTypes = ['object', 'array', 'string', 'bool', 'int', 'long', 'double', 'decimal', 'number', 'date', 'objectId', 'binData', 'timestamp', 'regex', 'null', 'minKey', 'maxKey', 'javascript', 'javascriptWithScope', 'symbol', 'undefined'] as const
export const mongoSchemaEditableKeywords = ['bsonType', 'description', 'title', 'enum', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties', 'additionalProperties'] as const
export type MongoSchemaKeyword = typeof mongoSchemaEditableKeywords[number]
const error = (message: string) => Error('MONGO_SCHEMA: ' + message)
export const mongoSchemaObject = (value: unknown): value is MongoSchemaObject => !!value && typeof value === 'object' && !Array.isArray(value)
const owns = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key)
const put = (object: MongoSchemaObject, key: string, value: MongoJson) => Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true })
export const mongoSchemaPathKey = (path: MongoSchemaPath) => JSON.stringify(path)
function decimalKey(token: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token)!
  const fraction = match[3] || '', digits = (match[2]! + fraction).replace(/^0+/, '')
  if (!digits) return '0'
  const trimmed = digits.replace(/0+$/, '')
  return match[1] + trimmed + 'e' + (BigInt(match[4] || '0') - BigInt(fraction.length) + BigInt(digits.length - trimmed.length))
}

/** Reject source forms that JSON.parse/stringify would silently alter. Exact
 * 64-bit numbers are available through canonical Extended JSON in the raw view. */
export function parseMongoSchemaJson(text: string): MongoJson {
  if (text.length > 256 * 1024) throw error('验证规则过大，请使用原始 JSON 编辑。')
  let parsed: MongoJson
  try { parsed = JSON.parse(text) as MongoJson } catch { throw error('请输入有效的 JSON。') }
  let cursor = 0
  const whitespace = () => { while (/\s/.test(text[cursor] || '') && cursor < text.length) cursor++ }
  const stringToken = (): string => {
    const start = cursor++
    while (cursor < text.length) { if (text[cursor] === '\\') cursor += 2; else if (text[cursor++] === '"') break }
    return JSON.parse(text.slice(start, cursor)) as string
  }
  const scan = (depth: number) => {
    if (depth > 100) throw error('验证规则嵌套过深，请使用原始 JSON 编辑。')
    whitespace()
    if (text[cursor] === '"') { stringToken(); return }
    if (text[cursor] === '{') {
      cursor++; whitespace(); const keys = new Set<string>()
      while (text[cursor] !== '}') {
        whitespace(); const key = stringToken()
        if (keys.has(key)) throw error('JSON 包含重复字段，请先在原始 JSON 中处理。')
        keys.add(key); whitespace(); cursor++; scan(depth + 1); whitespace()
        if (text[cursor] !== ',') break
        cursor++
      }
      cursor++; return
    }
    if (text[cursor] === '[') {
      cursor++; whitespace()
      while (text[cursor] !== ']') { scan(depth + 1); whitespace(); if (text[cursor] !== ',') break; cursor++ }
      cursor++; return
    }
    const start = cursor
    while (cursor < text.length && !/[\s,}\]]/.test(text[cursor]!)) cursor++
    const token = text.slice(start, cursor)
    if (/^-?\d/.test(token)) {
      const value = Number(token)
      if (!Number.isFinite(value) || Object.is(value, -0) || Number.isInteger(value) && !Number.isSafeInteger(value) || decimalKey(token) !== decimalKey(String(value))) throw error('数值无法无损转换，请在原始 JSON 中使用 Extended JSON。')
    }
  }
  scan(0)
  return parsed
}

export function parseMongoValidator(text: string): MongoSchemaObject {
  const value = parseMongoSchemaJson(text)
  if (!mongoSchemaObject(value)) throw error('验证规则必须是 JSON 对象。')
  return value
}

export function mongoSchemaLocations(validator: MongoSchemaObject): MongoSchemaLocation[] {
  const locations: MongoSchemaLocation[] = []
  function visit(value: MongoSchemaObject, path: MongoSchemaPath) {
    if (owns(value, '$jsonSchema') && mongoSchemaObject(value.$jsonSchema)) locations.push({ path: [...path, '$jsonSchema'], label: [...path, '$jsonSchema'].join(' / ') })
    for (const key of ['$and', '$or', '$nor']) {
      const clauses = value[key]
      if (Array.isArray(clauses)) clauses.forEach((clause, index) => { if (mongoSchemaObject(clause)) visit(clause, [...path, key, index]) })
    }
  }
  visit(validator, [])
  return locations
}

export function mongoSchemaAt(validator: MongoSchemaObject, path: MongoSchemaPath): MongoSchemaObject {
  let node: MongoJson = validator
  for (const key of path) {
    if (!node || typeof node !== 'object' || !owns(node, key)) throw error('字段已变化，请重新选择。')
    node = (node as Record<string | number, MongoJson>)[key]!
  }
  if (!mongoSchemaObject(node)) throw error('此定义需要在原始 JSON 中编辑。')
  return node
}

export function mongoSchemaNodes(validator: MongoSchemaObject, root: MongoSchemaPath): MongoSchemaNode[] {
  const nodes: MongoSchemaNode[] = []
  function visit(path: MongoSchemaPath, label: string, depth: number, kind: MongoSchemaNode['kind'], parentPath?: MongoSchemaPath, property?: string) {
    const schema = mongoSchemaAt(validator, path)
    const required = parentPath ? mongoSchemaAt(validator, parentPath).required : undefined
    nodes.push({ path, label, depth, kind, schema, parentPath, property, required: property !== undefined && Array.isArray(required) && required.includes(property) })
    if (mongoSchemaObject(schema.properties)) for (const [key, value] of Object.entries(schema.properties)) if (mongoSchemaObject(value)) visit([...path, 'properties', key], key, depth + 1, 'property', path, key)
    if (mongoSchemaObject(schema.items)) visit([...path, 'items'], '[]', depth + 1, 'items', path)
    else if (Array.isArray(schema.items)) schema.items.forEach((value, index) => { if (mongoSchemaObject(value)) visit([...path, 'items', index], '[' + index + ']', depth + 1, 'items', path) })
  }
  visit(root, '$jsonSchema', 0, 'root')
  return nodes
}

function validKeyword(key: MongoSchemaKeyword, value: MongoJson) {
  if (key === 'bsonType') {
    const values = Array.isArray(value) ? value : [value]
    if (!values.length || new Set(values).size !== values.length || values.some(v => typeof v !== 'string' || !(mongoBsonTypes as readonly string[]).includes(v))) throw error('请选择有效的 BSON 类型。')
  } else if (['title', 'description', 'pattern'].includes(key)) {
    if (typeof value !== 'string') throw error('请输入文本。')
  } else if (key === 'enum') {
    if (!Array.isArray(value) || !value.length || new Set(value.map(v => JSON.stringify(v))).size !== value.length) throw error('枚举值必须是非空且不重复的 JSON 数组。')
  } else if (['minimum', 'maximum', 'multipleOf'].includes(key)) {
    // Canonical numeric EJSON from an existing schema is retained by unedited
    // keys. The visual numeric control deliberately writes finite JSON numbers.
    if (typeof value !== 'number' || !Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value) || key === 'multipleOf' && value <= 0) throw error('请输入有效的数值。')
  } else if (/^(min|max)(Length|Items|Properties)$/.test(key)) {
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw error('请输入非负整数。')
  } else if (typeof value !== 'boolean') throw error('请选择有效的布尔值。')
}

export function updateMongoSchemaKeywords(text: string, path: MongoSchemaPath, changes: Partial<Record<MongoSchemaKeyword, MongoJson | undefined>>): string {
  const validator = parseMongoValidator(text), schema = mongoSchemaAt(validator, path)
  for (const [key, value] of Object.entries(changes)) {
    if (!(mongoSchemaEditableKeywords as readonly string[]).includes(key)) throw error('此定义需要在原始 JSON 中编辑。')
    if (value === undefined) delete schema[key]
    else { validKeyword(key as MongoSchemaKeyword, value); put(schema, key, value) }
  }
  for (const [min, max] of [['minimum', 'maximum'], ['minLength', 'maxLength'], ['minItems', 'maxItems'], ['minProperties', 'maxProperties']] as const) {
    if ((owns(changes, min) || owns(changes, max)) && typeof schema[min] === 'number' && typeof schema[max] === 'number' && schema[min] > schema[max]) throw error('最小值不能大于最大值。')
  }
  return JSON.stringify(validator, null, 2)
}

export function updateMongoSchemaKeyword(text: string, path: MongoSchemaPath, key: MongoSchemaKeyword, value: MongoJson | undefined): string {
  return updateMongoSchemaKeywords(text, path, { [key]: value })
}

function fieldName(name: string) { if (!name || name.includes('\0')) throw error('字段名称不能为空或包含空字符。'); return name }

export function addMongoSchemaField(text: string, parentPath: MongoSchemaPath, name: string, bsonType = 'string'): string {
  fieldName(name); validKeyword('bsonType', bsonType)
  const validator = parseMongoValidator(text), parent = mongoSchemaAt(validator, parentPath)
  if (parent.properties !== undefined && !mongoSchemaObject(parent.properties)) throw error('此定义需要在原始 JSON 中编辑。')
  const properties = (parent.properties ?? {}) as MongoSchemaObject
  if (owns(properties, name)) throw error('字段名称已存在。')
  put(properties, name, { bsonType }); put(parent, 'properties', properties)
  return JSON.stringify(validator, null, 2)
}

export function renameMongoSchemaField(text: string, parentPath: MongoSchemaPath, name: string, next: string): string {
  fieldName(next)
  const validator = parseMongoValidator(text), parent = mongoSchemaAt(validator, parentPath), properties = parent.properties
  if (!mongoSchemaObject(properties) || !owns(properties, name)) throw error('字段已变化，请重新选择。')
  if (name === next) return text
  if (owns(properties, next)) throw error('字段名称已存在。')
  const renamed: MongoSchemaObject = {}
  for (const [key, value] of Object.entries(properties)) put(renamed, key === name ? next : key, value)
  put(parent, 'properties', renamed)
  if (Array.isArray(parent.required)) parent.required = [...new Set(parent.required.map(value => value === name ? next : value))]
  return JSON.stringify(validator, null, 2)
}

export function removeMongoSchemaField(text: string, parentPath: MongoSchemaPath, name: string): string {
  const validator = parseMongoValidator(text), parent = mongoSchemaAt(validator, parentPath), properties = parent.properties
  if (!mongoSchemaObject(properties) || !owns(properties, name)) throw error('字段已变化，请重新选择。')
  delete properties[name]
  if (Array.isArray(parent.required)) { parent.required = parent.required.filter(value => value !== name); if (!parent.required.length) delete parent.required }
  return JSON.stringify(validator, null, 2)
}

export function setMongoSchemaRequired(text: string, parentPath: MongoSchemaPath, name: string, required: boolean): string {
  const validator = parseMongoValidator(text), parent = mongoSchemaAt(validator, parentPath)
  if (!mongoSchemaObject(parent.properties) || !owns(parent.properties, name)) throw error('字段已变化，请重新选择。')
  if (parent.required !== undefined && (!Array.isArray(parent.required) || parent.required.some(value => typeof value !== 'string'))) throw error('此定义需要在原始 JSON 中编辑。')
  const values = (parent.required || []) as string[]
  parent.required = required ? [...new Set([...values, name])] : values.filter(value => value !== name)
  if (!parent.required.length) delete parent.required
  return JSON.stringify(validator, null, 2)
}

export function addMongoSchemaItems(text: string, path: MongoSchemaPath): string {
  const validator = parseMongoValidator(text), schema = mongoSchemaAt(validator, path)
  if (schema.items !== undefined) throw error('数组元素定义已存在。')
  schema.items = { bsonType: 'string' }
  return JSON.stringify(validator, null, 2)
}

export function addMongoJsonSchema(text: string): string {
  const validator = parseMongoValidator(text)
  if (owns(validator, '$jsonSchema')) throw error('根层 JSON Schema 已存在。')
  validator.$jsonSchema = { bsonType: 'object', properties: {} }
  return JSON.stringify(validator, null, 2)
}

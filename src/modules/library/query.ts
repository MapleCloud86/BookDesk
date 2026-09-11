import type { Book } from './types'
import {
  FIELDS,
  UNSET_KEY,
  displayValue,
  fieldLabel,
  opLabel,
  type FieldContext,
  type FieldKey,
  type FilterOp,
  type RawValue,
} from './fields'

/* ============================================================
   书库查询：筛选（多条件 + AND/OR）· 排序（多关键字）· 分组（单字段）
   全部由字段注册表驱动，与具体字段解耦。
   ============================================================ */

export type FilterJoin = 'and' | 'or'

export interface FilterRule {
  id: string
  field: FieldKey
  op: FilterOp
  /** 单值 / 多选数组 / 区间 [min, max]；无值运算符为 undefined */
  value?: string | number | boolean | string[] | [number | null, number | null]
}

export interface SortRule {
  field: FieldKey
  dir: 'asc' | 'desc'
}

export type GroupField = FieldKey | 'none'

export interface BookGroup {
  key: string
  label: string
  books: Book[]
}

export function newRuleId(): string {
  return `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

function raw(b: Book, field: FieldKey, ctx: FieldContext): RawValue {
  return FIELDS[field]?.raw(b, ctx)
}

/** 排序取值：枚举类字段按「展示名」排序（分类按分类名、格式按 EPUB/PDF/文本） */
function sortValue(b: Book, field: FieldKey, ctx: FieldContext): RawValue {
  const def = FIELDS[field]
  if (!def) return null
  const v = def.raw(b, ctx)
  if (def.kind === 'enum' && def.format && v != null && v !== '') return def.format(v, ctx) as string
  return v
}

function asList(v: RawValue): string[] {
  if (v == null || v === '') return []
  return Array.isArray(v) ? v.map(String) : [String(v)]
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}

/** 条件是否已填好（没填完的条件不参与过滤，避免列表闪空） */
export function ruleReady(r: FilterRule): boolean {
  const shape = r.op === 'between' ? 'two' : r.op === 'anyOf' || r.op === 'allOf' || r.op === 'noneOf' ? 'many' : null
  if (shape === null) {
    const def = FIELDS[r.field]
    const kind = def?.kind
    if (kind === 'boolean' || r.op === 'empty' || r.op === 'notEmpty') return true
    return r.value !== undefined && r.value !== '' && r.value !== null
  }
  if (shape === 'two') {
    const v = r.value as [number | null, number | null] | undefined
    return Array.isArray(v) && (v[0] != null || v[1] != null)
  }
  return Array.isArray(r.value) && r.value.length > 0
}

/** 单条规则匹配 */
export function matchRule(b: Book, r: FilterRule, ctx: FieldContext): boolean {
  const v = raw(b, r.field, ctx)
  const list = asList(v)

  switch (r.op) {
    case 'empty':
      return list.length === 0
    case 'notEmpty':
      return list.length > 0
    case 'isTrue':
      return v === true
    case 'isFalse':
      return v === false
    case 'contains':
      return list.some((x) => x.toLowerCase().includes(String(r.value ?? '').toLowerCase()))
    case 'notContains':
      return !list.some((x) => x.toLowerCase().includes(String(r.value ?? '').toLowerCase()))
    case 'equals':
      return list.some((x) => x.toLowerCase() === String(r.value ?? '').toLowerCase())
    case 'startsWith':
      return list.some((x) => x.toLowerCase().startsWith(String(r.value ?? '').toLowerCase()))
    case 'endsWith':
      return list.some((x) => x.toLowerCase().endsWith(String(r.value ?? '').toLowerCase()))
    case 'is':
      return list.includes(String(r.value ?? ''))
    case 'isNot':
      return !list.includes(String(r.value ?? ''))
    case 'anyOf': {
      const set = (r.value as string[]) ?? []
      return set.length === 0 || list.some((x) => set.includes(x))
    }
    case 'allOf': {
      const set = (r.value as string[]) ?? []
      return set.every((x) => list.includes(x))
    }
    case 'noneOf': {
      const set = (r.value as string[]) ?? []
      return !list.some((x) => set.includes(x))
    }
    case 'eq':
    case 'ne':
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = toNum(v)
      const b2 = toNum(r.value)
      if (a == null || b2 == null) return false
      if (r.op === 'eq') return a === b2
      if (r.op === 'ne') return a !== b2
      if (r.op === 'gt') return a > b2
      if (r.op === 'gte') return a >= b2
      if (r.op === 'lt') return a < b2
      return a <= b2
    }
    case 'between': {
      const a = toNum(v)
      const [lo, hi] = (r.value as [number | null, number | null]) ?? [null, null]
      if (a == null) return false
      if (lo != null && a < lo) return false
      if (hi != null && a > hi) return false
      return true
    }
  }
  return true
}

/** 多条件筛选（join 决定「满足全部 / 满足任一」） */
export function filterBooks(
  books: Book[],
  filters: FilterRule[],
  join: FilterJoin,
  ctx: FieldContext,
): Book[] {
  const active = filters.filter(ruleReady)
  if (active.length === 0) return books
  return books.filter((b) =>
    join === 'and'
      ? active.every((r) => matchRule(b, r, ctx))
      : active.some((r) => matchRule(b, r, ctx)),
  )
}

/** 搜索：跨书名字 / 作者 / 出版社 / 描述 / 标签 / ISBN 的全文匹配 */
export function searchBooks(books: Book[], q: string): Book[] {
  const key = q.trim().toLowerCase()
  if (!key) return books
  return books.filter((b) =>
    [b.title, b.author, b.publisher ?? '', b.description ?? '', b.isbn ?? '', ...b.tags]
      .join(' ')
      .toLowerCase()
      .includes(key),
  )
}

/** 多关键字排序：按顺序比较，空值恒排在最后 */
export function sortBooksBy(books: Book[], sort: SortRule[], ctx: FieldContext): Book[] {
  if (sort.length === 0) return books
  const arr = [...books]
  arr.sort((a, b) => {
    for (const s of sort) {
      const def = FIELDS[s.field]
      if (!def) continue
      const va = sortValue(a, s.field, ctx)
      const vb = sortValue(b, s.field, ctx)
      const ae = isEmpty(va)
      const be = isEmpty(vb)
      if (ae && be) continue
      // 空值恒排在最后（与升降序无关）
      if (ae) return 1
      if (be) return -1
      const r = compare(va, vb, def.kind)
      if (r !== 0) return s.dir === 'asc' ? r : -r
    }
    return 0
  })
  return arr
}

function isEmpty(v: RawValue): boolean {
  return v == null || v === '' || (Array.isArray(v) && v.length === 0)
}

function compare(a: RawValue, b: RawValue, kind: string): number {
  if (kind === 'number' || kind === 'progress' || kind === 'date') {
    return Number(a) - Number(b)
  }
  if (kind === 'boolean') {
    return Number(a === true) - Number(b === true)
  }
  const sa = Array.isArray(a) ? a.join(' ') : String(a)
  const sb = Array.isArray(b) ? b.join(' ') : String(b)
  return sa.localeCompare(sb, 'zh')
}

/** 分组（单选字段；标签/主题类字段一本书可落入多组） */
export function buildGroups(
  books: Book[],
  groupBy: GroupField,
  ctx: FieldContext,
): BookGroup[] {
  if (groupBy === 'none') return [{ key: 'all', label: '全部', books }]
  const def = FIELDS[groupBy]
  if (!def?.group) return [{ key: 'all', label: '全部', books }]

  const map = new Map<string, { label: string; order: number; books: Book[] }>()
  for (const b of books) {
    const entries = def.group(b, ctx)
    for (const e of entries) {
      const cur = map.get(e.key) ?? { label: e.label, order: e.order ?? Number.MAX_SAFE_INTEGER, books: [] }
      cur.books.push(b)
      map.set(e.key, cur)
    }
  }
  return [...map.entries()]
    .sort((x, y) => x[1].order - y[1].order || y[1].books.length - x[1].books.length || x[1].label.localeCompare(y[1].label, 'zh'))
    .map(([key, v]) => ({ key, label: v.label, books: v.books }))
}

/** 活动条件的人话描述，如「标签 含任一项 哲学、通识」 */
export function describeRule(r: FilterRule, ctx: FieldContext): string {
  const shape = r.op === 'between' ? 'two' : r.op === 'anyOf' || r.op === 'allOf' || r.op === 'noneOf' ? 'many' : 'one'
  if (r.op === 'isTrue' || r.op === 'isFalse' || r.op === 'empty' || r.op === 'notEmpty') {
    return `${fieldLabel(r.field)} ${opLabel(r.op)}`
  }
  if (shape === 'two') {
    const [lo, hi] = (r.value as [number | null, number | null]) ?? [null, null]
    const f = (v: number | null) => (v == null ? '…' : displayValue(r.field, v, ctx))
    return `${fieldLabel(r.field)} ${f(lo)} ~ ${f(hi)}`
  }
  return `${fieldLabel(r.field)} ${opLabel(r.op)} ${displayValue(r.field, r.value, ctx)}`
}

export function describeSort(s: SortRule): string {
  return `${fieldLabel(s.field)} ${s.dir === 'asc' ? '↑' : '↓'}`
}

export { UNSET_KEY }

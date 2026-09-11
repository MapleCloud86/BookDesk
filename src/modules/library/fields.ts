import type { Annotation } from '@/modules/notes'
import type { Book, Category } from './types'
import { FORMAT_LABEL } from './types'

/* ============================================================
   书库字段注册表
   筛选 / 排序 / 分组 共用同一份字段定义：
   新增字段只在这里加一条，三处控件自动可用。
   ============================================================ */

export type FieldKind = 'text' | 'tags' | 'enum' | 'number' | 'date' | 'progress' | 'boolean'
export type RawValue = string | string[] | number | boolean | null
export interface GroupEntry {
  key: string
  label: string
  order?: number
}

/** 字段上下文：分类名、批注数等需要跨表解析的信息 */
export interface FieldContext {
  categories: Category[]
  annotations: Annotation[]
}

export interface FieldDef {
  key: string
  label: string
  kind: FieldKind
  raw: (b: Book, ctx: FieldContext) => RawValue
  format?: (v: unknown, ctx: FieldContext) => string
  options?: (books: Book[], ctx: FieldContext) => { value: string; label: string; count: number }[]
  group?: (b: Book, ctx: FieldContext) => GroupEntry[]
  hint?: string
}

/** 分类名解析（筛选、分组、导出共用） */
export function categoryName(id: string, ctx: FieldContext): string {
  return ctx.categories.find((c) => c.id === id)?.name ?? '未分类'
}

/** 候选值统计：按出现次数降序，其次按中文标签排序 */
export function countOptions(
  books: Book[],
  get: (b: Book) => string | string[],
  _ctx: FieldContext,
  label?: (v: string) => string,
): { value: string; label: string; count: number }[] {
  const map = new Map<string, number>()
  for (const b of books) {
    const v = get(b)
    for (const item of Array.isArray(v) ? v : [v]) {
      if (item == null || item === '') continue
      map.set(item, (map.get(item) ?? 0) + 1)
    }
  }
  return [...map.entries()]
    .map(([value, count]) => ({ value, label: label ? label(value) : value, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh'))
}

/** 日期按「年-月」聚合 */
function monthKey(ts: number | undefined): string | null {
  if (!ts) return null
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}`
}

/** 正文字数（列表 / 图注不计入） */
function countChars(book: Book): number {
  if (!book.blocks) return 0
  let n = 0
  for (const blk of book.blocks) {
    if (blk.type === 'list') n += blk.items.join('').length
    else if ('text' in blk && typeof blk.text === 'string') n += blk.text.length
  }
  return n
}

const EMPTY_CTX: FieldContext = { categories: [], annotations: [] }

const num = (v: number | undefined): number | null => (typeof v === 'number' ? v : null)

/** 分组名：空值统一为「未设置」 */
export const UNSET_KEY = '__unset__'
const unset = (): GroupEntry => ({ key: UNSET_KEY, label: '未设置', order: 9999 })

const FIELDS_LIST: FieldDef[] = [
  { key: 'title', label: '书名', kind: 'text', raw: (b) => b.title },
  {
    key: 'author',
    label: '作者',
    kind: 'text',
    raw: (b) => b.author,
    group: (b) => (b.author ? [{ key: b.author, label: b.author }] : [unset()]),
  },
  {
    key: 'publisher',
    label: '出版社',
    kind: 'text',
    raw: (b) => b.publisher ?? null,
    group: (b) => (b.publisher ? [{ key: b.publisher, label: b.publisher }] : [unset()]),
  },
  {
    key: 'category',
    label: '分类',
    kind: 'enum',
    raw: (b) => b.category,
    format: (v, ctx) => categoryName(String(v), ctx),
    options: (books, ctx) => countOptions(books, (b) => b.category, ctx, (v) => categoryName(v, ctx)),
    group: (b, ctx) => [{ key: b.category, label: categoryName(b.category, ctx) }],
  },
  {
    key: 'format',
    label: '格式',
    kind: 'enum',
    raw: (b) => b.format,
    format: (v) => FORMAT_LABEL[v as Book['format']] ?? String(v),
    options: (books) =>
      countOptions(
        books,
        (b) => b.format,
        EMPTY_CTX,
        (v) => FORMAT_LABEL[v as Book['format']] ?? v,
      ),
    group: (b) => [{ key: b.format, label: FORMAT_LABEL[b.format], order: 0 }],
  },
  {
    key: 'tags',
    label: '标签',
    kind: 'tags',
    raw: (b) => b.tags,
    options: (books) => countOptions(books, (b) => b.tags, EMPTY_CTX),
    group: (b) => (b.tags.length ? b.tags.map((t) => ({ key: t, label: t })) : [unset()]),
  },
  {
    key: 'progress',
    label: '阅读进度',
    kind: 'progress',
    raw: (b) => b.progress,
    format: (v) => `${Math.round(Number(v) * 100)}%`,
    hint: '0 – 1',
    group: (b) => [
      b.progress <= 0
        ? { key: 'unread', label: '未读', order: 0 }
        : b.progress >= 1
          ? { key: 'finished', label: '读完', order: 2 }
          : { key: 'reading', label: '在读', order: 1 },
    ],
  },
  {
    key: 'rating',
    label: '评分',
    kind: 'number',
    raw: (b) => num(b.rating),
    format: (v) => `${v} 星`,
    group: (b) =>
      b.rating
        ? [{ key: String(b.rating), label: `${b.rating} 星`, order: 5 - b.rating }]
        : [unset()],
  },
  {
    key: 'publishedYear',
    label: '出版年',
    kind: 'number',
    raw: (b) => num(b.publishedYear),
    group: (b) =>
      b.publishedYear
        ? [{ key: String(b.publishedYear), label: `${b.publishedYear} 年` }]
        : [unset()],
  },
  {
    key: 'language',
    label: '语言',
    kind: 'enum',
    raw: (b) => b.language ?? null,
    options: (books) => countOptions(books, (b) => b.language ?? '', EMPTY_CTX),
    group: (b) => (b.language ? [{ key: b.language, label: b.language }] : [unset()]),
  },
  { key: 'isbn', label: 'ISBN', kind: 'text', raw: (b) => b.isbn ?? null },
  {
    key: 'fileSize',
    label: '文件大小',
    kind: 'number',
    raw: (b) => num(b.fileSize ?? b.file?.size),
    format: (v) => `${(Number(v) / 1024 / 1024).toFixed(2)} MB`,
    hint: '字节',
  },
  {
    key: 'addedAt',
    label: '入库时间',
    kind: 'date',
    raw: (b) => b.addedAt,
    format: (v) => new Date(Number(v)).toLocaleDateString('zh-CN'),
    group: (b) => {
      const k = monthKey(b.addedAt)
      return k ? [{ key: k, label: k }] : [unset()]
    },
  },
  {
    key: 'lastOpenedAt',
    label: '最近阅读',
    kind: 'date',
    raw: (b) => num(b.lastOpenedAt),
    format: (v) => new Date(Number(v)).toLocaleDateString('zh-CN'),
    group: (b) => {
      const k = monthKey(b.lastOpenedAt)
      return k ? [{ key: k, label: k }] : [unset()]
    },
  },
  {
    key: 'notes',
    label: '批注数',
    kind: 'number',
    raw: (b, ctx) => ctx.annotations.filter((a) => a.documentId === b.id).length,
  },
  { key: 'wordCount', label: '正文字数', kind: 'number', raw: (b) => countChars(b) },
  {
    key: 'hasContent',
    label: '有正文',
    kind: 'boolean',
    raw: (b) => !!(b.blocks && b.blocks.length > 0),
    format: (v) => (v ? '有正文' : '无正文（PDF 等）'),
    group: (b) => [
      b.blocks && b.blocks.length
        ? { key: 'yes', label: '有正文', order: 0 }
        : { key: 'no', label: '无正文', order: 1 },
    ],
  },
]

export const FIELDS = FIELDS_LIST.reduce<Record<string, FieldDef>>((acc, f) => {
  acc[f.key] = f
  return acc
}, {})

export type FieldKey = keyof typeof FIELDS

/** 字段列表（筛选 / 排序 / 分组的候选项都由它派生） */
export const FIELD_LIST = FIELDS_LIST
export const FIELD_KEYS: FieldKey[] = FIELDS_LIST.map((f) => f.key as FieldKey)
export const GROUPABLE_FIELDS: FieldKey[] = FIELDS_LIST.filter((f) => !!f.group).map(
  (f) => f.key as FieldKey,
)

export function fieldLabel(k: FieldKey): string {
  return FIELDS[k]?.label ?? k
}

/** 某字段的候选取值（枚举 / 标签 / 语言等） */
export function fieldOptions(
  field: FieldKey,
  books: Book[],
  ctx: FieldContext,
): { value: string; label: string; count: number }[] {
  return FIELDS[field]?.options?.(books, ctx) ?? []
}

/* ---------------- 运算符 ---------------- */

export type OpValueShape = 'none' | 'one' | 'two' | 'many'

export const OP_DEFS = {
  contains: { label: '包含', kinds: ['text', 'tags'], value: 'one' },
  notContains: { label: '不包含', kinds: ['text', 'tags'], value: 'one' },
  equals: { label: '等于', kinds: ['text'], value: 'one' },
  startsWith: { label: '开头是', kinds: ['text'], value: 'one' },
  endsWith: { label: '结尾是', kinds: ['text'], value: 'one' },
  empty: { label: '为空', kinds: ['text', 'tags', 'enum', 'number', 'date'], value: 'none' },
  notEmpty: { label: '不为空', kinds: ['text', 'tags', 'enum', 'number', 'date'], value: 'none' },
  is: { label: '是', kinds: ['enum'], value: 'one' },
  isNot: { label: '不是', kinds: ['enum'], value: 'one' },
  anyOf: { label: '含任一项', kinds: ['tags', 'enum'], value: 'many' },
  allOf: { label: '含全部', kinds: ['tags'], value: 'many' },
  noneOf: { label: '不含任一项', kinds: ['tags', 'enum'], value: 'many' },
  eq: { label: '=', kinds: ['number', 'progress', 'date'], value: 'one' },
  ne: { label: '≠', kinds: ['number', 'progress', 'date'], value: 'one' },
  gt: { label: '>', kinds: ['number', 'progress', 'date'], value: 'one' },
  gte: { label: '≥', kinds: ['number', 'progress', 'date'], value: 'one' },
  lt: { label: '<', kinds: ['number', 'progress', 'date'], value: 'one' },
  lte: { label: '≤', kinds: ['number', 'progress', 'date'], value: 'one' },
  between: { label: '介于', kinds: ['number', 'progress', 'date'], value: 'two' },
  isTrue: { label: '是（真）', kinds: ['boolean'], value: 'none' },
  isFalse: { label: '否（假）', kinds: ['boolean'], value: 'none' },
} as const satisfies Record<string, { label: string; kinds: FieldKind[]; value: OpValueShape }>

export type FilterOp = keyof typeof OP_DEFS

/** 某字段可用的运算符（按字段类型过滤） */
export function opsFor(field: FieldKey): FilterOp[] {
  const kind = FIELDS[field]?.kind ?? 'text'
  return (Object.keys(OP_DEFS) as FilterOp[]).filter((op) =>
    (OP_DEFS[op].kinds as readonly FieldKind[]).includes(kind),
  )
}

export function opLabel(op: FilterOp): string {
  return OP_DEFS[op]?.label ?? op
}

/** 字段的默认运算符 */
export function defaultOp(field: FieldKey): FilterOp {
  switch (FIELDS[field]?.kind ?? 'text') {
    case 'tags':
      return 'anyOf'
    case 'enum':
      return 'is'
    case 'boolean':
      return 'isTrue'
    case 'number':
    case 'date':
      return 'gte'
    case 'progress':
      return 'gt'
    default:
      return 'contains'
  }
}

/** 取值形态：决定筛选行里用哪种取值控件 */
export function opValueShape(op: FilterOp): OpValueShape {
  return OP_DEFS[op]?.value ?? 'one'
}

/** 展示值：条件描述条用（枚举走 format，数组用、连接） */
export function displayValue(field: FieldKey, value: unknown, ctx: FieldContext): string {
  if (value == null || value === '') return '（空）'
  const def = FIELDS[field]
  const fmt = (v: unknown) => (def?.format ? def.format(v, ctx) : String(v))
  return Array.isArray(value) ? value.map(fmt).join('、') : fmt(value)
}

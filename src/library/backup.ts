import type { Book, Category, LibrarySnapshot, LibraryView } from './types'
import { FIELD_KEYS, type FieldKey } from './fields'
import type { FilterRule, GroupField, SortRule } from './query'
import { newRuleId } from './query'

/* ============================================================
   书库备份：导出 / 解析导入文件（JSON）
   ============================================================ */

export interface BackupFile {
  app: 'shuan'
  version: 1
  exportedAt: string
  library: LibrarySnapshot
}

/** 去掉会话态字段（fileUrl）再序列化 */
export function stripFileUrl(book: Book): Book {
  const { fileUrl, ...rest } = book
  return rest as Book
}

export function buildBackup(source: LibrarySnapshot): BackupFile {
  return {
    app: 'shuan',
    version: 1,
    exportedAt: new Date().toISOString(),
    library: {
      books: source.books.map(stripFileUrl),
      categories: source.categories,
      annotations: source.annotations ?? [],
      filters: source.filters ?? [],
      filterJoin: source.filterJoin ?? 'and',
      sort: source.sort ?? [{ field: 'addedAt', dir: 'desc' }],
      groupBy: source.groupBy ?? 'none',
      view: source.view,
    },
  }
}

export type BackupParse =
  | { ok: true; snapshot: LibrarySnapshot }
  | { ok: false; error: string }

const VIEWS: LibraryView[] = ['table', 'list', 'card', 'shelf']
const VALID_FIELDS = new Set<string>(FIELD_KEYS)

/** 校验筛选条件（来自外部文件，字段/运算符不认识就丢弃） */
function parseFilters(raw: unknown): FilterRule[] {
  if (!Array.isArray(raw)) return []
  const out: FilterRule[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const rule = r as Partial<FilterRule>
    if (typeof rule.field !== 'string' || !VALID_FIELDS.has(rule.field)) continue
    if (typeof rule.op !== 'string') continue
    out.push({
      id: typeof rule.id === 'string' ? rule.id : newRuleId(),
      field: rule.field,
      op: rule.op,
      value: rule.value,
    })
  }
  return out
}

function parseSort(raw: unknown, legacyKey?: unknown, legacyDir?: unknown): SortRule[] {
  if (Array.isArray(raw)) {
    const out: SortRule[] = []
    for (const s of raw) {
      if (!s || typeof s !== 'object') continue
      const rule = s as Partial<SortRule>
      if (typeof rule.field !== 'string' || !VALID_FIELDS.has(rule.field)) continue
      out.push({ field: rule.field, dir: rule.dir === 'asc' ? 'asc' : 'desc' })
    }
    if (out.length) return out
  }
  // 旧备份：单关键字
  const field = typeof legacyKey === 'string' && VALID_FIELDS.has(legacyKey) ? legacyKey : 'addedAt'
  return [{ field: field as SortRule['field'], dir: legacyDir === 'asc' ? 'asc' : 'desc' }]
}

function parseGroup(raw: unknown): GroupField {
  if (raw === 'none' || raw == null) return 'none'
  if (typeof raw === 'string' && VALID_FIELDS.has(raw)) return raw as FieldKey
  return 'none'
}

export function parseBackup(text: string): BackupParse {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: '不是有效的 JSON 文件' }
  }
  const file = raw as Partial<BackupFile>
  const lib = (file?.library ?? raw) as Partial<LibrarySnapshot>

  if (!Array.isArray(lib.books)) return { ok: false, error: '文件里没有找到书籍数据（books）' }

  const books = lib.books
    .filter(
      (b): b is Book =>
        !!b && typeof b.id === 'string' && typeof b.title === 'string' && !!b.title,
    )
    .map(stripFileUrl)

  const categories: Category[] = Array.isArray(lib.categories)
    ? lib.categories.filter((c): c is Category => !!c && typeof c.id === 'string' && typeof c.name === 'string')
    : []

  return {
    ok: true,
    snapshot: {
      books,
      categories,
      annotations: Array.isArray(lib.annotations) ? lib.annotations : [],
      filters: parseFilters(lib.filters),
      filterJoin: lib.filterJoin === 'or' ? 'or' : 'and',
      sort: parseSort(
        lib.sort,
        (lib as { sortKey?: unknown }).sortKey,
        (lib as { sortDir?: unknown }).sortDir,
      ),
      groupBy: parseGroup(lib.groupBy),
      view: VIEWS.includes(lib.view as LibraryView) ? (lib.view as LibraryView) : 'card',
    },
  }
}

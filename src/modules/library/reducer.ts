import type { Book, Category, GroupField, LibrarySnapshot, LibraryView, PdfReadingResult } from './types'
import type { FilterJoin, FilterRule, SortRule } from './query'
import type { Annotation } from '@/modules/notes'
import { newRuleId } from './query'
import { FIELDS, defaultOp, type FieldKey } from './fields'
import type { LibraryPrefs } from './types'
import { seedBooks, seedCategories } from './books'
import { stripFileUrl } from './backup'

/* ============================================================
   图书管理 · 状态与动作（纯 reducer，无 React、无 IO）
   ============================================================ */

/* ============================================================
   图书管理 · 状态与动作（纯函数，无 React、无 IO）
   ============================================================ */

export interface LibraryState {
  books: Book[]
  categories: Category[]
  annotations: Annotation[]
  selectedIds: string[]
  /** 通用查询：多条件筛选 + 多关键字排序 + 单字段分组 */
  filters: FilterRule[]
  filterJoin: FilterJoin
  sort: SortRule[]
  groupBy: GroupField
  search: string
  view: LibraryView
  importOpen: boolean
  /** 共享右侧属性栏的书籍；对话引用与列表选择都更新此处，空数组表示关闭 */
  inspectBookIds: string[]
}

export type LibraryAction =
  | { type: 'cache-pdf-reading'; id: string; source: string; result: PdfReadingResult }
  | { type: 'select'; id: string }
  | { type: 'toggle-select'; id: string }
  | { type: 'clear-selection' }
  | { type: 'set-search'; q: string }
  | { type: 'set-filters'; filters: FilterRule[] }
  | { type: 'add-filter'; field?: FieldKey }
  | { type: 'update-filter'; id: string; patch: Partial<Omit<FilterRule, 'id'>> }
  | { type: 'remove-filter'; id: string }
  | { type: 'set-filter-join'; join: FilterJoin }
  | { type: 'clear-filters' }
  | { type: 'set-sort'; sort: SortRule[] }
  | { type: 'add-sort'; field?: FieldKey }
  | { type: 'update-sort'; index: number; patch: Partial<SortRule> }
  | { type: 'remove-sort'; index: number }
  | { type: 'move-sort'; index: number; delta: number }
  | { type: 'set-group'; group: GroupField }
  | { type: 'set-view'; view: LibraryView }
  /** 启动时套用浏览偏好（筛选 / 分组 / 排序 / 视图 / 搜索词） */
  | { type: 'apply-prefs'; prefs: Partial<LibraryPrefs> }
  | { type: 'set-rating'; id: string; rating: number }
  | { type: 'set-book-category'; id: string; category: string }
  | { type: 'add-tag'; id: string; tag: string }
  | { type: 'remove-tag'; id: string; tag: string }
  | { type: 'delete-books'; ids: string[] }
  | { type: 'add-books'; books: Book[] }
  | { type: 'add-annotation'; annotation: Annotation }
  | { type: 'remove-annotation'; id: string }
  | { type: 'update-annotation-note'; id: string; note: string }
  | { type: 'add-category'; name: string; id?: string }
  | { type: 'open-book'; id: string }
  | { type: 'inspect-book'; id: string | null }
  | { type: 'set-progress'; id: string; progress: number }
  | { type: 'toggle-import'; open?: boolean }
  // 快照
  | { type: 'hydrate'; snapshot: LibrarySnapshot }
  | { type: 'sync-hydrate'; snapshot: LibrarySnapshot }
  | { type: 'merge-snapshot'; books: Book[]; categories: Category[] }

/** 老备份/种子书籍若缺正文内容（早期被配额裁剪），从代码种子补齐 */
function repairSeedContent(books: Book[]): Book[] {
  const seedById = new Map(seedBooks.map((b) => [b.id, b]))
  return books.map((b) => {
    const s = seedById.get(b.id)
    if (s && s.blocks && !b.blocks) {
      return { ...b, blocks: s.blocks, outline: s.outline, references: s.references }
    }
    return b
  })
}

function applySnapshot(state: LibraryState, snap: LibrarySnapshot): LibraryState {
  return {
    ...state,
    books: repairSeedContent(snap.books.map(stripFileUrl)),
    categories: snap.categories.length ? snap.categories : seedCategories,
    annotations: snap.annotations ?? [],
    selectedIds: [],
    inspectBookIds: [],
    search: '',
    ...migrateQuery(snap),
  }
}

/** 旧快照（单关键字排序 + smartCategory/categoryFilter/…）→ 通用查询条件 */
export function migrateQuery(snap: Partial<LibrarySnapshot>): {
  filters: FilterRule[]
  filterJoin: FilterJoin
  sort: SortRule[]
  groupBy: GroupField
  view: LibraryView
} {
  if (Array.isArray(snap.filters)) {
    return {
      filters: snap.filters,
      filterJoin: snap.filterJoin === 'or' ? 'or' : 'and',
      sort: Array.isArray(snap.sort) && snap.sort.length ? snap.sort : [{ field: 'addedAt', dir: 'desc' }],
      groupBy: (snap.groupBy as GroupField) ?? 'none',
      view: snap.view ?? 'card',
    }
  }

  const legacy = snap as unknown as {
    sortKey?: string
    sortDir?: 'asc' | 'desc'
    groupBy?: string
    smartCategory?: string
    categoryFilter?: string
    formatFilter?: string
    tagFilter?: string | null
  }
  const filters: FilterRule[] = []
  const add = (field: FieldKey, op: FilterRule['op'], value?: FilterRule['value']) =>
    filters.push({ id: newRuleId(), field, op, value })

  switch (legacy.smartCategory) {
    case 'recent':
      add('lastOpenedAt', 'notEmpty')
      break
    case 'unread':
      add('progress', 'lte', 0)
      break
    case 'reading':
      add('progress', 'gt', 0)
      add('progress', 'lt', 1)
      break
    case 'finished':
      add('progress', 'gte', 1)
      break
    default:
      break
  }
  if (legacy.categoryFilter && legacy.categoryFilter !== 'all') add('category', 'is', legacy.categoryFilter)
  if (legacy.formatFilter && legacy.formatFilter !== 'all') add('format', 'is', legacy.formatFilter)
  if (legacy.tagFilter) add('tags', 'anyOf', [legacy.tagFilter])

  const field = (legacy.sortKey && legacy.sortKey in FIELDS ? legacy.sortKey : 'addedAt') as FieldKey
  return {
    filters,
    filterJoin: 'and',
    sort: [{ field, dir: legacy.sortDir === 'asc' ? 'asc' : 'desc' }],
    groupBy: (legacy.groupBy as GroupField) ?? 'none',
    view: snap.view ?? 'card',
  }
}

export function reducer(state: LibraryState, action: LibraryAction): LibraryState {
  switch (action.type) {
    case 'cache-pdf-reading':
      // 后台解析结束时书籍可能已删除或原文件已替换，不能覆盖另一份正文。
      return { ...state, books: state.books.map((book) => book.id === action.id && book.fileData === action.source
        ? { ...book, cover: book.cover.image || !action.result.coverImage ? book.cover : { ...book.cover, image: action.result.coverImage }, blocks: action.result.blocks, outline: action.result.outline, pdfReading: action.result.metadata } : book) }
    case 'select':
      return { ...state, selectedIds: [action.id], inspectBookIds: [action.id] }
    case 'toggle-select': {
      const selectedIds = state.selectedIds.includes(action.id)
        ? state.selectedIds.filter((i) => i !== action.id)
        : [...state.selectedIds, action.id]
      return { ...state, selectedIds, inspectBookIds: selectedIds }
    }
    case 'clear-selection':
      return { ...state, selectedIds: [], inspectBookIds: [] }
    case 'set-search':
      return { ...state, search: action.q }
    case 'set-filters':
      return { ...state, filters: action.filters }
    case 'add-filter': {
      const field = action.field ?? 'tags'
      return {
        ...state,
        filters: [...state.filters, { id: newRuleId(), field, op: defaultOp(field) }],
      }
    }
    case 'update-filter':
      return {
        ...state,
        filters: state.filters.map((f) => {
          if (f.id !== action.id) return f
          const next = { ...f, ...action.patch }
          // 换字段（或换运算符）时清掉不再适用的取值
          if (action.patch.field && action.patch.field !== f.field) {
            next.op = defaultOp(action.patch.field)
            next.value = undefined
          } else if (action.patch.op && action.patch.op !== f.op) {
            next.value = undefined
          }
          return next
        }),
      }
    case 'remove-filter':
      return { ...state, filters: state.filters.filter((f) => f.id !== action.id) }
    case 'set-filter-join':
      return { ...state, filterJoin: action.join }
    case 'clear-filters':
      return { ...state, filters: [], search: '' }
    case 'set-sort':
      return { ...state, sort: action.sort }
    case 'add-sort': {
      const field = action.field ?? 'title'
      return { ...state, sort: [...state.sort, { field, dir: 'asc' }] }
    }
    case 'update-sort':
      return {
        ...state,
        sort: state.sort.map((s, i) => (i === action.index ? { ...s, ...action.patch } : s)),
      }
    case 'remove-sort':
      return { ...state, sort: state.sort.filter((_, i) => i !== action.index) }
    case 'move-sort': {
      const next = [...state.sort]
      const to = action.index + action.delta
      if (to < 0 || to >= next.length) return state
      const [item] = next.splice(action.index, 1)
      next.splice(to, 0, item)
      return { ...state, sort: next }
    }
    case 'set-group':
      return { ...state, groupBy: action.group }
    case 'apply-prefs': {
      // 偏好里存的就是查询条件本体，交给 migrateQuery 统一兜底与兼容
      const query = migrateQuery(action.prefs as Partial<LibrarySnapshot>)
      return {
        ...state,
        ...query,
        search: typeof action.prefs.search === 'string' ? action.prefs.search : state.search,
      }
    }
    case 'set-view':
      return { ...state, view: action.view }
    case 'set-rating':
      return {
        ...state,
        books: state.books.map((b) => (b.id === action.id ? { ...b, rating: action.rating } : b)),
      }
    case 'set-book-category':
      return {
        ...state,
        books: state.books.map((b) =>
          b.id === action.id ? { ...b, category: action.category } : b,
        ),
      }
    case 'add-tag': {
      const tag = action.tag.trim()
      if (!tag) return state
      return {
        ...state,
        books: state.books.map((b) =>
          b.id === action.id && !b.tags.includes(tag) ? { ...b, tags: [...b.tags, tag] } : b,
        ),
      }
    }
    case 'remove-tag':
      return {
        ...state,
        books: state.books.map((b) =>
          b.id === action.id ? { ...b, tags: b.tags.filter((t) => t !== action.tag) } : b,
        ),
      }
    case 'delete-books':
      return {
        ...state,
        books: state.books.filter((b) => !action.ids.includes(b.id)),
        selectedIds: state.selectedIds.filter((i) => !action.ids.includes(i)),
        inspectBookIds: state.inspectBookIds.filter((i) => !action.ids.includes(i)),
      }
    case 'add-books':
      return { ...state, books: [...action.books, ...state.books] }
    case 'add-annotation':
      return { ...state, annotations: [...state.annotations, action.annotation] }
    case 'remove-annotation':
      return { ...state, annotations: state.annotations.filter((a) => a.id !== action.id) }
    case 'update-annotation-note':
      return {
        ...state,
        annotations: state.annotations.map((a) =>
          a.id === action.id ? { ...a, note: action.note } : a,
        ),
      }
    case 'add-category': {
      const name = action.name.trim()
      if (!name || state.categories.some((c) => c.name === name)) return state
      const id = action.id ?? `c-${Date.now()}`
      return { ...state, categories: [...state.categories, { id, name }] }
    }
    case 'inspect-book':
      return { ...state, inspectBookIds: action.id ? [action.id] : [] }
    case 'open-book':
      // 打开一本书：只记「最近阅读」时间；阅读页本身按路由加载
      return {
        ...state,
        books: state.books.map((b) =>
          b.id === action.id ? { ...b, lastOpenedAt: Date.now() } : b,
        ),
      }
    case 'set-progress':
      return {
        ...state,
        books: state.books.map((b) =>
          b.id === action.id ? { ...b, progress: Math.min(1, Math.max(0, action.progress)) } : b,
        ),
      }
    case 'toggle-import':
      return { ...state, importOpen: action.open ?? !state.importOpen }
    case 'hydrate':
      return applySnapshot(state, action.snapshot)
    case 'sync-hydrate': {
      const ids = new Set(action.snapshot.books.map((book) => book.id))
      return { ...state, books: repairSeedContent(action.snapshot.books.map(stripFileUrl)), categories: action.snapshot.categories, annotations: action.snapshot.annotations ?? [], selectedIds: state.selectedIds.filter((id) => ids.has(id)), inspectBookIds: state.inspectBookIds.filter((id) => ids.has(id)) }
    }
    case 'merge-snapshot': {
      const books = [...state.books]
      for (const b of action.books) {
        if (!books.some((x) => x.id === b.id)) books.unshift(b)
      }
      const categories = [...state.categories]
      for (const c of action.categories) {
        if (!categories.some((x) => x.id === c.id)) categories.push(c)
      }
      return { ...state, books, categories }
    }
    default:
      return state
  }
}

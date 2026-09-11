import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  Book,
  Category,
  GroupField,
  LibraryPrefs,
  LibrarySnapshot,
  LibraryView,
} from './types'
import type { FilterJoin, FilterRule, SortRule } from './query'
import {
  buildGroups,
  describeRule,
  describeSort,
  filterBooks,
  newRuleId,
  ruleReady,
  searchBooks,
  sortBooksBy,
  type BookGroup,
} from './query'
import { FIELDS, defaultOp, fieldOptions, type FieldContext, type FieldKey } from './fields'
import { seedBooks, seedCategories } from './books'
import type { Annotation } from '@/modules/notes'
import {
  loadLibrarySnapshot,
  saveLibrarySnapshot,
  readLegacySnapshot,
  clearLegacySnapshot,
  loadLibraryPrefs,
  saveLibraryPrefs,
} from '@/modules/library/storage'
import { stripFileUrl } from './backup'

/* ============================================================
   书案 · 书籍库状态（首页书籍管理）
   持久化：IndexedDB（异步）· 首次启动自动迁移旧版 localStorage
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
  /** 正在右侧检视属性的书（对话里点书籍实体时用，独立于列表多选） */
  inspectBookId: string | null
}

export type LibraryAction =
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

function reducer(state: LibraryState, action: LibraryAction): LibraryState {
  switch (action.type) {
    case 'select':
      return { ...state, selectedIds: [action.id] }
    case 'toggle-select':
      return {
        ...state,
        selectedIds: state.selectedIds.includes(action.id)
          ? state.selectedIds.filter((i) => i !== action.id)
          : [...state.selectedIds, action.id],
      }
    case 'clear-selection':
      return { ...state, selectedIds: [] }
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
      return { ...state, inspectBookId: action.id }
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

/* ---------------- 派生选择器 ---------------- */

export interface LibraryApi {
  state: LibraryState
  dispatch: React.Dispatch<LibraryAction>
  ready: boolean
  /** 本地持久化失败提示（null = 一切正常） */
  persistError: string | null
  visibleBooks: Book[]
  groups: BookGroup[]
  selectedBooks: Book[]
  stats: { total: number; read: number; avgProgress: number }
  /** 已生效的筛选条件（人话描述，用于活动条件条） */
  activeFilters: { id: string; text: string }[]
  activeSort: { index: number; text: string }[]
  /** 字段可选项（枚举/标签的候选取值） */
  optionsFor: (field: FieldKey) => { value: string; label: string; count: number }[]
  /** 某本书的批注/笔记（按时间升序） */
  annotationsFor: (documentId: string) => Annotation[]
}

const LibraryContext = createContext<LibraryApi | null>(null)

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, (): LibraryState => ({
    books: seedBooks,
    categories: seedCategories,
    annotations: [],
    selectedIds: [],
    filters: [],
    filterJoin: 'and',
    sort: [{ field: 'addedAt', dir: 'desc' }],
    groupBy: 'none',
    search: '',
    view: 'card',
    importOpen: false,
    inspectBookId: null,
  }))
  const [ready, setReady] = useState(false)
  /** 本地写入失败的提示（配额不足 / 浏览器限制），不静默失败 */
  const [persistError, setPersistError] = useState<string | null>(null)
  const booted = useRef(false)

  // 启动：读书库快照 + 浏览偏好；没有快照则迁移旧版 localStorage（并清理）
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    void (async () => {
      const [stored, prefs] = await Promise.all([loadLibrarySnapshot(), loadLibraryPrefs()])
      let snap = stored
      if (!snap) {
        snap = readLegacySnapshot()
        if (snap) {
          const ok = await saveLibrarySnapshot(snap)
          if (ok) clearLegacySnapshot()
        }
      }
      if (snap) dispatch({ type: 'hydrate', snapshot: snap })
      // 偏好覆盖快照里的查询条件：小键才是「上次离开时的样子」的事实源
      if (prefs) dispatch({ type: 'apply-prefs', prefs })
      setReady(true)
    })()
  }, [])

  // 写入 IndexedDB（防抖）
  useEffect(() => {
    if (!ready) return
    const t = window.setTimeout(() => {
      void saveLibrarySnapshot({
        books: state.books.map(stripFileUrl),
        categories: state.categories,
        annotations: state.annotations,
        filters: state.filters,
        filterJoin: state.filterJoin,
        sort: state.sort,
        groupBy: state.groupBy,
        view: state.view,
      }).then((ok) => setPersistError(ok ? null : '书库未能写入本地存储（空间不足或被浏览器限制）'))
    }, 150)
    return () => window.clearTimeout(t)
  }, [
    ready,
    state.books,
    state.categories,
    state.annotations,
    state.filters,
    state.filterJoin,
    state.sort,
    state.groupBy,
    state.view,
  ])

  // 浏览偏好单独落库（小键、写得勤）：与书库大快照互不牵连
  useEffect(() => {
    if (!ready) return
    const t = window.setTimeout(() => {
      void saveLibraryPrefs({
        version: 1,
        filters: state.filters,
        filterJoin: state.filterJoin,
        sort: state.sort,
        groupBy: state.groupBy,
        view: state.view,
        search: state.search,
        updatedAt: Date.now(),
      }).then((ok) => setPersistError(ok ? null : '浏览偏好未能写入本地存储'))
    }, 150)
    return () => window.clearTimeout(t)
  }, [ready, state.filters, state.filterJoin, state.sort, state.groupBy, state.view, state.search])

  const api = useMemo<LibraryApi>(() => {
    const fieldCtx: FieldContext = {
      categories: state.categories,
      annotations: state.annotations,
    }

    // 通用查询：搜索 → 筛选（多条件 AND/OR）→ 排序（多关键字）→ 分组（单字段）
    let books = searchBooks(state.books, state.search)
    books = filterBooks(books, state.filters, state.filterJoin, fieldCtx)
    books = sortBooksBy(books, state.sort, fieldCtx)
    const groups = buildGroups(books, state.groupBy, fieldCtx)

    const total = state.books.length
    const read = state.books.filter((b) => b.progress >= 1).length
    const avgProgress = total ? state.books.reduce((n, b) => n + b.progress, 0) / total : 0

    return {
      state,
      dispatch,
      ready,
      persistError,
      visibleBooks: books,
      groups,
      selectedBooks: state.books.filter((b) => state.selectedIds.includes(b.id)),
      stats: { total, read, avgProgress },
      activeFilters: state.filters
        .filter(ruleReady)
        .map((f) => ({ id: f.id, text: describeRule(f, fieldCtx) })),
      activeSort: state.sort.map((s, index) => ({ index, text: describeSort(s) })),
      optionsFor: (field: FieldKey) => fieldOptions(field, state.books, fieldCtx),
      annotationsFor: (documentId: string) =>
        state.annotations
          .filter((a) => a.documentId === documentId)
          .sort((a, b) => a.createdAt - b.createdAt),
    }
  }, [state, ready, persistError])

  if (!ready) {
    return (
      <>
        <div
          className="fixed inset-0 z-[200] grid place-items-center bg-background"
          aria-busy="true"
        >
          <div className="flex flex-col items-center gap-3 text-muted-foreground">
            <div className="font-serif text-2xl font-bold text-foreground">
              书案<span className="text-(--accent)">。</span>
            </div>
            <p className="text-xs">正在打开书库…</p>
          </div>
        </div>
        <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
      </>
    )
  }

  return <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
}

export function useLibrary(): LibraryApi {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary 必须在 <LibraryProvider> 内使用')
  return ctx
}

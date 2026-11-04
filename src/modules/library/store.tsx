import { currentAccess, isWeb } from '@/platform/access'
import { isDesktop } from '@/platform/desktop'
import { registerStorageFlusher, readStorageEntries, adoptStorageEntries } from '@/platform/storage/kv'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { Book, LibrarySnapshot } from './types'
import type { BookGroup } from './query'
import type { FieldKey } from './fields'
import {
  selectActiveFilters,
  selectActiveSort,
  selectAnnotationsFor,
  selectFieldCtx,
  selectFieldOptions,
  selectStats,
  selectVisible,
} from './selectors'
import type { Annotation } from '@/modules/notes'
import { seedBooks, seedCategories } from './books'
import {
  loadLibrarySnapshot,
  saveLibrarySnapshot,
  readLegacySnapshot,
  clearLegacySnapshot,
  loadLibraryPrefs,
  saveLibraryPrefs,
} from './storage'
import { stripFileUrl } from './backup'
import { reducer, type LibraryAction, type LibraryState } from './reducer'

/* ============================================================
   图书管理 · 状态订阅

   为什么不用单个 React context：`LibraryApi` 一个 value 涵盖状态 + 派生 + 操作，
   任何变化（含选中一本书、开关导入弹窗）都会让全部消费者重渲染，且把
   "搜索 → 筛选 → 排序 → 分组"整条派生管线压在同一个 useMemo 里。

   现在改为：**外部小 store + useSyncExternalStore 选择器订阅**
     · 组件只订阅自己真正需要的切片（含自定义相等函数），无关变化不再重渲染；
     · 派生用 useMemo 按依赖切片计算，选中/弹窗这类变化不再触发重算；
     · 操作（dispatch / optionsFor / annotationsFor）是稳定引用，只订阅操作的组件永不重渲染；
     · 需要"一次性读当前状态"（如发消息时）用 getState()，不必订阅。
   ============================================================ */

type Listener = () => void

export interface LibraryStore {
  getState(): LibraryState
  dispatch(action: LibraryAction): void
  subscribe(listener: Listener): () => void
}

function createLibraryStore(initial: LibraryState): LibraryStore {
  let state = initial
  const listeners = new Set<Listener>()
  return {
    getState: () => state,
    dispatch(action) {
      const next = reducer(state, action)
      if (next === state) return
      state = next
      for (const l of [...listeners]) l()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/* ---------------- 上下文：store（稳定）· 状态标志 · 操作 ---------------- */

const StoreContext = createContext<LibraryStore | null>(null)
const StatusContext = createContext<{ ready: boolean; persistError: string | null }>({
  ready: true,
  persistError: null,
})

function useStore(): LibraryStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useLibrary* 必须在 <LibraryProvider> 内使用')
  return store
}

/** 浅比较：对象/数组形状的切片用得上（默认是 Object.is） */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/**
 * 选择器订阅：只在选中值发生（按 isEqual 判定）变化时重渲染。
 * 实现遵循 useSyncExternalStore 的 with-selector 模式，带快照缓存，避免无限重渲染。
 */
export function useLibrarySelector<T>(
  selector: (state: LibraryState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const store = useStore()
  const selectorRef = useRef(selector)
  selectorRef.current = selector
  const isEqualRef = useRef(isEqual)
  isEqualRef.current = isEqual
  const memo = useRef<{ state: LibraryState; value: T } | null>(null)

  const getSnapshot = useCallback(() => {
    const state = store.getState()
    const m = memo.current
    if (m && m.state === state) return m.value
    const next = selectorRef.current(state)
    if (m && isEqualRef.current(m.value, next)) {
      memo.current = { state, value: m.value }
      return m.value
    }
    memo.current = { state, value: next }
    return next
  }, [store])

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)
}

/* ---------------- 细粒度 hooks ---------------- */

/** 完整状态订阅（全量重渲染，尽量别用；迁移期兼容旧调用） */
export function useLibraryState(): LibraryState {
  return useLibrarySelector((s) => s)
}

/** 状态标志：ready / persistError（变化极少） */
export function useLibraryStatus(): { ready: boolean; persistError: string | null } {
  return useContext(StatusContext)
}

export interface LibraryActions {
  dispatch(action: LibraryAction): void
  /** 一次性读取当前状态（不订阅，用于发消息、批量动作等） */
  getState(): LibraryState
  optionsFor(field: FieldKey): { value: string; label: string; count: number }[]
  annotationsFor(documentId: string): Annotation[]
}

/** 操作集合：引用稳定，只订阅操作的组件永不因数据变化重渲染 */
export function useLibraryActions(): LibraryActions {
  const store = useStore()
  return useMemo<LibraryActions>(
    () => ({
      dispatch: (action) => store.dispatch(action),
      getState: () => store.getState(),
      optionsFor: (field) => {
        const state = store.getState()
        return selectFieldOptions(state, field, selectFieldCtx(state))
      },
      annotationsFor: (documentId) => selectAnnotationsFor(store.getState().annotations, documentId),
    }),
    [store],
  )
}

/** 当前视图可见的书与分组：只随"查询相关切片 / 书库数据"变化而重算 */
export function useVisibleBooks(): { books: Book[]; groups: BookGroup[] } {
  const books = useLibrarySelector((s) => s.books)
  const search = useLibrarySelector((s) => s.search)
  const filters = useLibrarySelector((s) => s.filters)
  const filterJoin = useLibrarySelector((s) => s.filterJoin)
  const sort = useLibrarySelector((s) => s.sort)
  const groupBy = useLibrarySelector((s) => s.groupBy)
  const categories = useLibrarySelector((s) => s.categories)
  const annotations = useLibrarySelector((s) => s.annotations)
  return useMemo(
    () => selectVisible({ books, search, filters, filterJoin, sort, groupBy, categories, annotations } as LibraryState),
    [books, search, filters, filterJoin, sort, groupBy, categories, annotations],
  )
}

/** 选择态：只订阅 selectedIds */
export function useSelection(): string[] {
  return useLibrarySelector((s) => s.selectedIds)
}

/** 选中的书（多选批量操作） */
export function useSelectedBooks(): Book[] {
  const selectedIds = useSelection()
  const books = useLibrarySelector((s) => s.books)
  return useMemo(() => books.filter((b) => selectedIds.includes(b.id)), [books, selectedIds])
}

/** 书库统计 */
export function useLibraryStats(): { total: number; read: number; avgProgress: number } {
  const books = useLibrarySelector((s) => s.books)
  return useMemo(() => selectStats(books), [books])
}

/** 生效中的查询（条件条 / 排序文案） */
export function useActiveQuery(): {
  activeFilters: { id: string; text: string }[]
  activeSort: { index: number; text: string }[]
} {
  const filters = useLibrarySelector((s) => s.filters)
  const filterJoin = useLibrarySelector((s) => s.filterJoin)
  const sort = useLibrarySelector((s) => s.sort)
  const categories = useLibrarySelector((s) => s.categories)
  const annotations = useLibrarySelector((s) => s.annotations)
  return useMemo(() => {
    const state = { filters, filterJoin, sort, categories, annotations } as LibraryState
    return { activeFilters: selectActiveFilters(state), activeSort: selectActiveSort(state) }
  }, [filters, filterJoin, sort, categories, annotations])
}

/** 共享属性栏的书籍（对话引用与列表单选 / 多选） */
export function useInspectBookIds(): string[] {
  return useLibrarySelector((s) => s.inspectBookIds)
}

/** 单本书（按 id；书库数据不变则引用不变） */
export function useBook(id: string | null): Book | null {
  const books = useLibrarySelector((s) => s.books)
  return useMemo(() => (id ? (books.find((b) => b.id === id) ?? null) : null), [books, id])
}

/**
 * 对话主区需要的组合视图：书库书目（@ 提及候选）+ 批注（上下文 Tab）+ 当前视图名。
 * 这三块之外的书库变化（选中、筛选、弹窗）不会牵动对话。
 */
export function useLibraryView(): {
  state: { books: Book[]; annotations: Annotation[]; view: string }
  dispatch: LibraryActions['dispatch']
  getState: LibraryActions['getState']
} {
  const books = useLibrarySelector((s) => s.books)
  const annotations = useLibrarySelector((s) => s.annotations)
  const view = useLibrarySelector((s) => s.view)
  const actions = useLibraryActions()
  const state = useMemo(() => ({ books, annotations, view }), [books, annotations, view])
  return { state, dispatch: actions.dispatch, getState: actions.getState }
}

/* ---------------- Provider ---------------- */

export function LibraryProvider({ children }: { children: ReactNode }) {
  const storeRef = useRef<LibraryStore | null>(null)
  if (!storeRef.current) {
    storeRef.current = createLibraryStore({
      books: isDesktop() ? [] : !isWeb() ? seedBooks : currentAccess().role === 'guest' ? seedBooks.filter((book) => book.blocks?.length).slice(0, 3) : [],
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
      inspectBookIds: [],
    })
  }
  const store = storeRef.current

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
      if (!snap && !isWeb()) {
        snap = readLegacySnapshot()
        if (snap) {
          const ok = await saveLibrarySnapshot(snap)
          if (ok) clearLegacySnapshot()
        }
      }
      if (snap) store.dispatch({ type: 'hydrate', snapshot: snap })
      else if (isWeb() || isDesktop()) {
        const initial = store.getState()
        const ok = await saveLibrarySnapshot({ ...initial, books: initial.books.map(stripFileUrl) })
        if (!ok) setPersistError('初始书库保存失败，请检查存储空间或网络连接')
      }
      // 偏好覆盖快照里的查询条件：小键才是「上次离开时的样子」的事实源
      if (prefs) store.dispatch({ type: 'apply-prefs', prefs })
      setReady(true)
    })()
  }, [store])

  /* 持久化：在 provider 内直接订阅 store（不经 context），
     按"要落库的切片"做浅比较——选中态 / 弹窗开关这类变化不再触发写盘，
     provider 自身也不会因为数据变化而重渲染。 */
  useEffect(() => {
    if (!ready) return
    const pickSnapshot = (s: LibraryState) => ({
      books: s.books,
      categories: s.categories,
      annotations: s.annotations,
      filters: s.filters,
      filterJoin: s.filterJoin,
      sort: s.sort,
      groupBy: s.groupBy,
      view: s.view,
    })
    const pickPrefs = (s: LibraryState) => ({
      filters: s.filters,
      filterJoin: s.filterJoin,
      sort: s.sort,
      groupBy: s.groupBy,
      view: s.view,
      search: s.search,
    })

    let snapshotTimer = 0
    let prefsTimer = 0
    let lastSnapshot = pickSnapshot(store.getState())
    let lastPrefs = pickPrefs(store.getState())

    const flushSnapshot = async () => {
      const slice = lastSnapshot
      const ok = await saveLibrarySnapshot({ ...slice, books: slice.books.map(stripFileUrl) })
      setPersistError(ok ? null : '书库保存失败，请检查存储空间或网络连接')
      if (!ok) throw new Error('书库尚未保存')
    }
    const flushPrefs = () => {
      void saveLibraryPrefs({ version: 1, ...lastPrefs, updatedAt: Date.now() }).then((ok) =>
        setPersistError(ok ? null : '浏览偏好未能写入本地存储'),
      )
    }

    const unsubscribe = store.subscribe(() => {
      const state = store.getState()

      const snapshot = pickSnapshot(state)
      if (!shallowEqual(snapshot, lastSnapshot)) {
        lastSnapshot = snapshot
        window.clearTimeout(snapshotTimer)
        snapshotTimer = window.setTimeout(() => { void flushSnapshot().catch(() => {}) }, 150)
      }

      const prefs = pickPrefs(state)
      if (!shallowEqual(prefs, lastPrefs)) {
        lastPrefs = prefs
        window.clearTimeout(prefsTimer)
        prefsTimer = window.setTimeout(flushPrefs, 150)
      }
    })

    const unregister = isDesktop() ? registerStorageFlusher(async () => {
      window.clearTimeout(snapshotTimer)
      window.clearTimeout(prefsTimer)
      await flushSnapshot()
      flushPrefs()
    }) : () => {}
    let refreshing = false, active = true, refreshAgain = false
    const refresh = () => {
      if (refreshing) { refreshAgain = true; return }
      refreshing = true
      void (async () => {
        do {
          refreshAgain = false
          const before = store.getState()
          window.clearTimeout(snapshotTimer)
          await flushSnapshot()
          if (!active) return
          if (store.getState() !== before) { refreshAgain = true; continue }
          const entries = await readStorageEntries(['library'])
          if (!active) return
          // Do not adopt a read baseline until its exact contents are shown to the user.
          if (store.getState() !== before) { refreshAgain = true; continue }
          const snapshot = entries.library.value as LibrarySnapshot | null
          adoptStorageEntries(entries)
          if (snapshot) store.dispatch({ type: 'sync-hydrate', snapshot })
        } while (active && refreshAgain)
      })().catch((error: Error) => { if (active) setPersistError(error.message) }).finally(() => { refreshing = false })
    }
    if (isDesktop()) window.addEventListener('shuan-storage-remote', refresh)
    return () => {
      active = false
      unregister()
      window.removeEventListener('shuan-storage-remote', refresh)
      unsubscribe()
      window.clearTimeout(snapshotTimer)
      window.clearTimeout(prefsTimer)
    }
  }, [ready, store])

  const status = useMemo(() => ({ ready, persistError }), [ready, persistError])

  const tree = (
    <StatusContext.Provider value={status}>
      <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
    </StatusContext.Provider>
  )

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
        {tree}
      </>
    )
  }

  return tree
}

/* ---------------- 迁移期兼容：全量订阅的旧 API ---------------- */

export interface LibraryApi extends LibraryActions {
  state: LibraryState
  ready: boolean
  persistError: string | null
  visibleBooks: Book[]
  groups: BookGroup[]
  selectedBooks: Book[]
  stats: { total: number; read: number; avgProgress: number }
  activeFilters: { id: string; text: string }[]
  activeSort: { index: number; text: string }[]
}

/**
 * @deprecated 全量订阅：任何状态变化都会重渲染本组件。
 * 新代码请用 useLibrarySelector / useVisibleBooks / useSelection / useLibraryActions 等细粒度 hooks。
 */
export function useLibrary(): LibraryApi {
  const state = useLibraryState()
  const actions = useLibraryActions()
  const status = useLibraryStatus()
  const { books: visibleBooks, groups } = useVisibleBooks()
  const selectedBooks = useSelectedBooks()
  const stats = useLibraryStats()
  const { activeFilters, activeSort } = useActiveQuery()
  return { ...actions, ...status, state, visibleBooks, groups, selectedBooks, stats, activeFilters, activeSort }
}

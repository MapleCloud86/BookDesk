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
import type { Book } from './types'
import type { BookGroup } from './query'
import type { FieldKey } from './fields'
import {
  selectActiveFilters,
  selectActiveSort,
  selectAnnotationsFor,
  selectFieldCtx,
  selectFieldOptions,
  selectSelectedBooks,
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
   图书管理 · Provider（订阅状态 + 派生选择器 + 持久化 effect）
   纯状态与动作在 reducer.ts；持久化键位在 storage.ts。
   ============================================================ */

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
    const fieldCtx = selectFieldCtx(state)
    const { books, groups } = selectVisible(state, fieldCtx)

    return {
      state,
      dispatch,
      ready,
      persistError,
      visibleBooks: books,
      groups,
      selectedBooks: selectSelectedBooks(state),
      stats: selectStats(state.books),
      activeFilters: selectActiveFilters(state, fieldCtx),
      activeSort: selectActiveSort(state),
      optionsFor: (field: FieldKey) => selectFieldOptions(state, field, fieldCtx),
      annotationsFor: (documentId: string) => selectAnnotationsFor(state.annotations, documentId),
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

import type { Book } from './types'
import type { FieldContext, FieldKey } from './fields'
import { fieldOptions } from './fields'
import {
  buildGroups,
  describeRule,
  describeSort,
  filterBooks,
  ruleReady,
  searchBooks,
  sortBooksBy,
  type BookGroup,
} from './query'
import type { Annotation } from '@/modules/notes'
import type { LibraryState } from './reducer'

/* ============================================================
   图书管理 · 派生选择器（纯函数）
   输入 state → 输出视图需要的数据，无 React、无 IO，可直接单测。
   Provider 只负责订阅与组装，不再内联这些逻辑。
   ============================================================ */

/** 字段上下文：分类名 / 批注数等跨表解析信息 */
export function selectFieldCtx(state: LibraryState): FieldContext {
  return { categories: state.categories, annotations: state.annotations }
}

export interface VisibleResult {
  books: Book[]
  groups: BookGroup[]
}

/** 通用查询：搜索 → 筛选（AND/OR）→ 排序（多关键字）→ 分组（单字段） */
export function selectVisible(state: LibraryState, ctx: FieldContext = selectFieldCtx(state)): VisibleResult {
  let books = searchBooks(state.books, state.search)
  books = filterBooks(books, state.filters, state.filterJoin, ctx)
  books = sortBooksBy(books, state.sort, ctx)
  return { books, groups: buildGroups(books, state.groupBy, ctx) }
}

export interface LibraryStats {
  total: number
  read: number
  avgProgress: number
}

export function selectStats(books: Book[]): LibraryStats {
  const total = books.length
  const read = books.filter((b) => b.progress >= 1).length
  const avgProgress = total ? books.reduce((n, b) => n + b.progress, 0) / total : 0
  return { total, read, avgProgress }
}

/** 生效中的筛选条件（人话描述，用于活动条件条） */
export function selectActiveFilters(
  state: LibraryState,
  ctx: FieldContext = selectFieldCtx(state),
): { id: string; text: string }[] {
  return state.filters.filter(ruleReady).map((f) => ({ id: f.id, text: describeRule(f, ctx) }))
}

/** 生效中的排序（多关键字） */
export function selectActiveSort(state: LibraryState): { index: number; text: string }[] {
  return state.sort.map((s, index) => ({ index, text: describeSort(s) }))
}

/** 某字段的候选取值（枚举 / 标签 / 语言等） */
export function selectFieldOptions(
  state: LibraryState,
  field: FieldKey,
  ctx: FieldContext = selectFieldCtx(state),
): { value: string; label: string; count: number }[] {
  return fieldOptions(field, state.books, ctx)
}

/** 某本书的批注（按时间升序） */
export function selectAnnotationsFor(annotations: Annotation[], documentId: string): Annotation[] {
  return annotations
    .filter((a) => a.documentId === documentId)
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** 选中的书（多选批量操作用） */
export function selectSelectedBooks(state: LibraryState): Book[] {
  return state.books.filter((b) => state.selectedIds.includes(b.id))
}

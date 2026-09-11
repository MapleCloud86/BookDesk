import type { AgentDataPort, AgentUiState } from './ports'
import { FIELDS, type FieldContext } from '@/modules/library'
import { describeRule, describeSort } from '@/modules/library'
import type { AgentEvent } from './ports'
import type { ToolEnv } from './tools'
import type { BookMeta, NoteMeta, StewardContext } from './types'

/* ============================================================
   上下文拼装：把书库 + 会话状态压成给 Agent 的快照
   全字段元数据 + 批注全文 + 会话轨迹 + 当前 UI 状态
   （正文不进 prompt，模型需要时用 book.content 工具按需读）
   ============================================================ */

export interface ContextExtra {
  section: string
  view: string
  events: AgentEvent[]
  maxBooks?: number
}

export function buildFieldCtx(state: AgentDataPort): FieldContext {
  return { categories: state.categories, annotations: state.annotations }
}

/** 当前界面状态（给 ui.state 工具与模型看）：查询条件转成人话 */
export function buildUiState(state: AgentDataPort, extra: { section: string; view: string }): AgentUiState {
  const ctx = buildFieldCtx(state)
  return {
    section: extra.section,
    view: extra.view,
    selectedBookIds: state.selectedIds,
    query: {
      search: state.search,
      filters: state.filters.map((f) => describeRule(f, ctx)),
      join: state.filterJoin,
      sort: state.sort.map(describeSort),
      groupBy: state.groupBy,
    },
  }
}

/**
 * 只读工具的执行环境。
 * M2 之后工具由浏览器侧执行（桥经 SSE 下发调用），所以这个构造被
 * 「本地 mock 循环」与「chat 的工具端」共用，保证两边看到同一个数据面。
 */
export function buildToolEnv(
  state: AgentDataPort,
  events: AgentEvent[],
  section: string,
  view: string,
): ToolEnv {
  return {
    state,
    fieldCtx: buildFieldCtx(state),
    events,
    ui: buildUiState(state, { section, view }),
  }
}

export function buildContext(state: AgentDataPort, extra: ContextExtra): StewardContext {
  const ctx = buildFieldCtx(state)
  const catName = (id: string) => state.categories.find((c) => c.id === id)?.name ?? '未分类'
  const noteCount = (bookId: string) => state.annotations.filter((a) => a.documentId === bookId).length

  const books: BookMeta[] = state.books.map((b) => ({
    id: b.id,
    title: b.title,
    author: b.author,
    format: b.format,
    categoryId: b.category,
    categoryName: catName(b.category),
    tags: b.tags,
    progress: b.progress,
    rating: b.rating,
    publisher: b.publisher,
    publishedYear: b.publishedYear,
    language: b.language,
    isbn: b.isbn,
    description: b.description?.slice(0, 240),
    fileSize: b.file?.size,
    addedAt: b.addedAt,
    lastOpenedAt: b.lastOpenedAt,
    wordCount: Number(FIELDS.wordCount.raw(b, ctx) ?? 0),
    noteCount: noteCount(b.id),
    hasContent: !!(b.blocks && b.blocks.length > 0),
  }))

  const titleOf = (id: string) => state.books.find((b) => b.id === id)?.title ?? id

  const notes: NoteMeta[] = state.annotations
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 60)
    .map((a) => ({
      id: a.id,
      bookId: a.documentId,
      bookTitle: titleOf(a.documentId),
      quote: a.quote.slice(0, 300),
      note: a.note.slice(0, 300),
      color: a.color,
      createdAt: a.createdAt,
    }))

  const byCategory = state.categories
    .map((c) => ({ name: c.name, count: state.books.filter((b) => b.category === c.id).length }))
    .filter((c) => c.count > 0)
  const byFormat = (['epub', 'pdf', 'text'] as const).map((f) => ({
    format: f,
    count: state.books.filter((b) => b.format === f).length,
  }))

  const tail = (extra.maxBooks ?? 300) < state.books.length ? extra.maxBooks ?? 300 : undefined

  return {
    books: tail ? books.slice(0, tail) : books,
    categories: state.categories,
    notes,
    stats: {
      total: state.books.length,
      unread: state.books.filter((b) => b.progress <= 0).length,
      reading: state.books.filter((b) => b.progress > 0 && b.progress < 1).length,
      finished: state.books.filter((b) => b.progress >= 1).length,
      noteCount: state.annotations.length,
      byCategory,
      byFormat,
    },
    ui: buildUiState(state, extra),
  }
}


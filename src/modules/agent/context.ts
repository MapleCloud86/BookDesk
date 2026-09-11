import type { LibraryState } from '@/modules/library'
import { FIELDS, type FieldContext } from '@/modules/library'
import { describeRule, describeSort } from '@/modules/library'
import type { SessionEvent } from '@/session/types'
import type { BookMeta, NoteMeta, StewardContext } from './types'

/* ============================================================
   上下文拼装：把书库 + 会话状态压成给 Agent 的快照
   全字段元数据 + 批注全文 + 会话轨迹 + 当前 UI 状态
   （正文不进 prompt，模型需要时用 book.content 工具按需读）
   ============================================================ */

export interface ContextExtra {
  section: string
  view: string
  events: SessionEvent[]
  transcript: { role: 'user' | 'assistant' | 'tool' | 'system'; text: string }[]
  maxBooks?: number
}

const EVENT_TEXT_LIMIT = 160

function eventLine(e: SessionEvent): string {
  const clip = (s: unknown, n = EVENT_TEXT_LIMIT) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n)
  switch (e.type) {
    case 'user.message':
      return `用户：${clip(e.payload.text)}`
    case 'assistant.message':
      return `你：${clip(e.payload.text)}`
    case 'proposal.create':
      return `建议[${clip(e.payload.status, 20)}]：${clip(e.payload.title)}`
    case 'proposal.resolve':
      return `确认结果：${clip(e.payload.summary ?? e.payload.status)}`
    case 'tool.call':
      return `工具调用：${clip(e.payload.name, 40)} ${clip(JSON.stringify(e.payload.args ?? {}), 80)}`
    case 'tool.result':
      return `工具结果：${clip(e.payload.summary)}`
    case 'error':
      return `错误：${clip(e.payload.message)}`
    default:
      return `${e.type}`
  }
}

export function buildFieldCtx(state: LibraryState): FieldContext {
  return { categories: state.categories, annotations: state.annotations }
}

export function buildContext(state: LibraryState, extra: ContextExtra): StewardContext {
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
    ui: {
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
    },
    transcript: extra.events.slice(-14).map((e) => ({
      role: e.type === 'user.message' ? 'user' : e.type.startsWith('tool') ? 'tool' : 'assistant',
      text: eventLine(e),
    })),
  }
}


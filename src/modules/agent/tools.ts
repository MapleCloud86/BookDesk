import type { AgentDataPort } from './ports'
import { FIELDS, fieldLabel } from '@/modules/library'
import {
  buildGroups,
  describeRule,
  filterBooks,
  searchBooks,
  sortBooksBy,
  type FilterJoin,
  type FilterRule,
  type GroupField,
  type SortRule,
} from '@/modules/library'
import type { Book } from '@/modules/library'
import type { FieldContext } from '@/modules/library'
import type { SessionEvent } from '@/session/types'
import type { StewardContext, ToolCall, ToolResult, ToolSpec } from './types'

/* ============================================================
   只读工具集：模型「先查再答」的手脚
   全部在书案侧（浏览器）执行，不碰网络、不写数据。
   ============================================================ */

export interface ToolEnv {
  /** 只读数据面（LibraryState 结构上满足它） */
  state: AgentDataPort
  fieldCtx: FieldContext
  events: SessionEvent[]
  ui: StewardContext['ui']
}

const DEFAULT_LIMIT = 40
/** 正文一次返回的字符上限，避免把 prompt 撑爆 */
const MAX_CHARS = 6000

function bookLine(b: Book, ctx: FieldContext): string {
  const bits = [
    b.id,
    b.title,
    b.author,
    `分类:${ctx.categories.find((c) => c.id === b.category)?.name ?? '未分类'}`,
    `格式:${b.format}`,
    b.tags.length ? `标签:${b.tags.join('/')}` : '标签:无',
    b.rating ? `${b.rating}星` : '',
    b.progress >= 1 ? '读完' : b.progress > 0 ? `在读${Math.round(b.progress * 100)}%` : '未读',
    b.publishedYear ? `${b.publishedYear}年` : '',
    b.publisher ? b.publisher : '',
  ].filter(Boolean)
  return bits.join('｜')
}

function fullBook(b: Book, ctx: FieldContext) {
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    format: b.format,
    category: ctx.categories.find((c) => c.id === b.category)?.name ?? '未分类',
    categoryId: b.category,
    tags: b.tags,
    progress: b.progress,
    rating: b.rating ?? null,
    publisher: b.publisher ?? null,
    publishedYear: b.publishedYear ?? null,
    language: b.language ?? null,
    isbn: b.isbn ?? null,
    description: b.description?.slice(0, 400) ?? null,
    fileSizeMB: b.file ? +(b.file.size / 1024 / 1024).toFixed(2) : null,
    addedAt: new Date(b.addedAt).toISOString().slice(0, 10),
    lastOpenedAt: b.lastOpenedAt ? new Date(b.lastOpenedAt).toISOString().slice(0, 10) : null,
    wordCount: FIELDS.wordCount.raw(b, ctx),
    noteCount: FIELDS.notes.raw(b, ctx),
    hasContent: !!(b.blocks && b.blocks.length > 0),
    blockCount: b.blocks?.length ?? 0,
  }
}

/** 正文分页 / grep：块 id 一并返回，供批注定位 */
function pageBlocks(book: Book, offset: number, limit: number, grep?: string) {
  const blocks = book.blocks ?? []
  const lines = blocks.map((blk, i) => {
    if (blk.type === 'list') return `[${i}|${blk.id}] ${blk.items.join(' / ')}`
    if (blk.type === 'figure') return `[${i}|${blk.id}] （图：${blk.caption ?? ''}）`
    if (blk.type === 'heading') return `[${i}|${blk.id}] ${'#'.repeat(blk.level)} ${blk.text}`
    return `[${i}|${blk.id}] ${'text' in blk ? blk.text : ''}`
  })
  const matched = grep ? lines.filter((l) => l.includes(grep)) : lines
  const slice = matched.slice(offset, offset + limit)
  let text = slice.join('\n')
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + ' …（截断）'
  return {
    total: lines.length,
    matched: matched.length,
    from: offset,
    returned: slice.length,
    text,
    hasMore: offset + slice.length < matched.length,
  }
}

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/* ---------------- 工具清单 ---------------- */

export const TOOLS: ToolSpec[] = [
  {
    name: 'library.search',
    description:
      '按任意字段筛选/排序/分组书库（与图书馆页同一套查询模型）。字段可用：书名/作者/出版社/分类/格式/标签/阅读进度/评分/出版年/语言/ISBN/文件大小/入库时间/最近阅读/批注数/正文字数/有正文。运算符：contains|notContains|equals|startsWith|endsWith|empty|notEmpty|is|isNot|anyOf|allOf|noneOf|eq|ne|gt|gte|lt|lte|between',
    params: {
      search: '全文关键词（可空）',
      filters: '条件数组 [{field,op,value}]；日期/数字区间用 value:[min,max]',
      join: 'and | or（默认 and）',
      sort: '排序 [{field,dir}]，多关键字按顺序',
      groupBy: '分组字段或 none',
      limit: '返回条数上限（默认 40）',
    },
    example:
      '{"filters":[{"field":"publisher","op":"empty"}],"sort":[{"field":"addedAt","dir":"desc"}]}',
  },
  {
    name: 'library.stats',
    description: '书库统计：总数、未读/在读/读完、按分类与格式分布、批注数',
    params: {},
  },
  {
    name: 'book.get',
    description: '取一本书的全部字段（含描述、ISBN、字数、批注数、正文块数）',
    params: { id: '书籍 id' },
    example: '{"id":"b-philosophy"}',
  },
  {
    name: 'book.outline',
    description: '取一本书的目录（标题层级与块 id）',
    params: { id: '书籍 id' },
  },
  {
    name: 'book.content',
    description:
      '分页读取正文（按块）。用 offset/limit 翻页，或用 grep 在正文里搜关键词（返回命中块）。块 id 可用于 add-note 定位。',
    params: {
      id: '书籍 id',
      offset: '起始块（默认 0）',
      limit: '块数（默认 20）',
      grep: '关键词（可选）',
    },
    example: '{"id":"doc-paper","grep":"插件","limit":10}',
  },
  {
    name: 'notes.list',
    description: '列出批注（可限定某本书），返回 id、原文摘录、我的笔记、时间',
    params: { bookId: '可选：限定书籍', limit: '条数（默认 30）' },
  },
  {
    name: 'notes.search',
    description: '在批注原文与笔记里搜关键词',
    params: { q: '关键词' },
  },
  {
    name: 'session.recent',
    description: '最近若干条会话事件（用户说了什么、你回了什么、建议有没有被应用）',
    params: { limit: '条数（默认 12）' },
  },
  {
    name: 'ui.state',
    description: '当前界面状态：所在页签、视图、选中的书、正在生效的筛选与排序',
    params: {},
  },
]

export function toolSpecs(): ToolSpec[] {
  return TOOLS
}

/* ---------------- 执行 ---------------- */

export function runTool(call: ToolCall, env: ToolEnv): ToolResult {
  const { state, fieldCtx, events, ui } = env
  const ok = (content: string, meta?: Record<string, unknown>): ToolResult => ({
    id: call.id,
    name: call.name,
    ok: true,
    content,
    meta,
  })
  const fail = (content: string): ToolResult => ({ id: call.id, name: call.name, ok: false, content })

  try {
    switch (call.name) {
      case 'library.search': {
        const limit = num(call.args.limit, DEFAULT_LIMIT)
        const filters = Array.isArray(call.args.filters) ? (call.args.filters as FilterRule[]) : []
        const join: FilterJoin = call.args.join === 'or' ? 'or' : 'and'
        const sort = Array.isArray(call.args.sort) ? (call.args.sort as SortRule[]) : []
        const groupBy =
          typeof call.args.groupBy === 'string' ? (call.args.groupBy as GroupField) : 'none'

        let books = searchBooks(state.books, str(call.args.search))
        books = filterBooks(books, filters, join, fieldCtx)
        const matched = books.length
        books = sortBooksBy(books, sort.length ? sort : [{ field: 'addedAt', dir: 'desc' }], fieldCtx)
        const groups = groupBy !== 'none' ? buildGroups(books, groupBy, fieldCtx) : []

        const condText = filters
          .map((f) => describeRule(f, fieldCtx))
          .join(join === 'and' ? ' 且 ' : ' 或 ')
        const head = [
          `命中 ${matched} 本`,
          condText ? `条件：${condText}` : '',
          sort.length
            ? `排序：${sort.map((s) => `${fieldLabel(s.field)}${s.dir === 'asc' ? '↑' : '↓'}`).join(' → ')}`
            : '',
          groups.length
            ? `分组(${groupBy})：${groups.map((g) => `${g.label}×${g.books.length}`).join('、')}`
            : '',
        ]
          .filter(Boolean)
          .join('｜')
        const list = books
          .slice(0, limit)
          .map((b) => bookLine(b, fieldCtx))
          .join('\n')
        return ok(
          `${head}\n${list}${matched > limit ? `\n…（共 ${matched} 本，仅列前 ${limit}）` : ''}`,
          { matched, ids: books.slice(0, limit).map((b) => b.id) },
        )
      }

      case 'library.stats': {
        const s = {
          total: state.books.length,
          unread: state.books.filter((b) => b.progress <= 0).length,
          reading: state.books.filter((b) => b.progress > 0 && b.progress < 1).length,
          finished: state.books.filter((b) => b.progress >= 1).length,
          noteCount: state.annotations.length,
          byCategory: fieldCtx.categories.map((c) => ({
            name: c.name,
            count: state.books.filter((b) => b.category === c.id).length,
          })),
          byFormat: (['epub', 'pdf', 'text'] as const).map((f) => ({
            format: f,
            count: state.books.filter((b) => b.format === f).length,
          })),
        }
        return ok(JSON.stringify(s, null, 1))
      }

      case 'book.get': {
        const book = state.books.find((b) => b.id === str(call.args.id))
        if (!book) return fail(`没有这本书：${str(call.args.id)}`)
        return ok(JSON.stringify(fullBook(book, fieldCtx), null, 1))
      }

      case 'book.outline': {
        const book = state.books.find((b) => b.id === str(call.args.id))
        if (!book) return fail(`没有这本书：${str(call.args.id)}`)
        const outline = book.outline ?? []
        if (outline.length === 0) return ok('这本书没有目录（可能没有正文）')
        return ok(
          outline
            .map((o) => `${'  '.repeat(Math.max(0, o.level - 1))}${o.title} [${o.blockId}]`)
            .join('\n'),
        )
      }

      case 'book.content': {
        const book = state.books.find((b) => b.id === str(call.args.id))
        if (!book) return fail(`没有这本书：${str(call.args.id)}`)
        if (!book.blocks || book.blocks.length === 0) {
          return fail('这本书没有可读正文（PDF 或未收录）')
        }
        const page = pageBlocks(
          book,
          num(call.args.offset, 0),
          Math.min(num(call.args.limit, 20), 60),
          str(call.args.grep) || undefined,
        )
        return ok(
          `《${book.title}》共 ${page.total} 块，命中 ${page.matched}，本次返回 ${page.returned}（从 ${page.from}）${page.hasMore ? '，还有更多' : ''}\n${page.text}`,
          { bookId: book.id, from: page.from, returned: page.returned },
        )
      }

      case 'notes.list': {
        const limit = num(call.args.limit, 30)
        const bookId = str(call.args.bookId)
        const list = state.annotations
          .filter((a) => !bookId || a.documentId === bookId)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
        if (list.length === 0) return ok('没有批注')
        const title = (id: string) => state.books.find((b) => b.id === id)?.title ?? id
        return ok(
          list
            .map(
              (a) =>
                `${a.id}｜《${title(a.documentId)}》｜${new Date(a.createdAt).toISOString().slice(0, 16).replace('T', ' ')}｜摘录：${a.quote.slice(0, 120)}${a.note ? `｜笔记：${a.note.slice(0, 160)}` : '｜(无笔记)'}`,
            )
            .join('\n'),
          { ids: list.map((a) => a.id) },
        )
      }

      case 'notes.search': {
        const q = str(call.args.q).toLowerCase()
        if (!q) return fail('缺少关键词 q')
        const list = state.annotations.filter(
          (a) => a.quote.toLowerCase().includes(q) || a.note.toLowerCase().includes(q),
        )
        if (list.length === 0) return ok(`没有匹配「${q}」的批注`)
        return ok(
          list
            .slice(0, 30)
            .map(
              (a) => `${a.id}｜${a.quote.slice(0, 120)}${a.note ? `｜笔记：${a.note.slice(0, 120)}` : ''}`,
            )
            .join('\n'),
        )
      }

      case 'session.recent': {
        const limit = num(call.args.limit, 12)
        const list = events.slice(-limit)
        if (list.length === 0) return ok('本会话还没有事件')
        const line = (e: SessionEvent): string => {
          switch (e.type) {
            case 'user.message':
              return `用户：${String(e.payload.text ?? '').slice(0, 200)}`
            case 'assistant.message':
              return `你：${String(e.payload.text ?? '').slice(0, 200)}`
            case 'proposal.create':
              return `建议：${String(e.payload.title ?? '')}（${String(e.payload.status ?? 'pending')}）`
            case 'tool.call':
              return `工具调用：${String(e.payload.name ?? '')}`
            case 'tool.result':
              return `工具结果：${String(e.payload.summary ?? '').slice(0, 160)}`
            default:
              return `${e.type}：${JSON.stringify(e.payload).slice(0, 160)}`
          }
        }
        return ok(list.map(line).join('\n'))
      }

      case 'ui.state':
        return ok(JSON.stringify(ui, null, 1))

      default:
        return fail(`未知工具：${call.name}`)
    }
  } catch (err) {
    return fail(`工具执行出错：${String(err)}`)
  }
}

import type { BookFormat } from '@/modules/library'
import type { FilterJoin, FilterRule, GroupField, SortRule } from '@/modules/library'

/* ============================================================
   读书管家：Agent 契约（书案侧）
   - 工具：模型可要求「先查再答」（只读，书案本地执行）
   - 动作：结构化写操作，书案按权限档执行（默认逐条确认，删除类需确认）
   ============================================================ */

/** 书籍元数据（全字段，工具与上下文共用） */
export interface BookMeta {
  id: string
  title: string
  author: string
  format: BookFormat
  categoryId: string
  categoryName: string
  tags: string[]
  progress: number
  rating?: number
  publisher?: string
  publishedYear?: number
  language?: string
  isbn?: string
  description?: string
  fileSize?: number
  addedAt: number
  lastOpenedAt?: number
  wordCount: number
  noteCount: number
  hasContent: boolean
}

export interface NoteMeta {
  id: string
  bookId: string
  bookTitle: string
  quote: string
  note: string
  color: string
  createdAt: number
}

/** 给模型的书库快照（含批注、会话轨迹与 UI 状态） */
export interface StewardContext {
  books: BookMeta[]
  categories: { id: string; name: string }[]
  notes: NoteMeta[]
  stats: {
    total: number
    unread: number
    reading: number
    finished: number
    noteCount: number
    byCategory: { name: string; count: number }[]
    byFormat: { format: string; count: number }[]
  }
  /** 当前界面状态（页签、选中书、生效查询） */
  ui: {
    section: string
    view: string
    selectedBookIds: string[]
    query: { search: string; filters: string[]; join: FilterJoin; sort: string[]; groupBy: GroupField }
  }
}

/* ---------------- 工具（只读，书案本地执行） ---------------- */

/**
 * 只读工具的**书案侧**描述（人类读的：设置页 tooltip、插件页表格、上下文 Tab）。
 *
 * 模型看到的契约（description + inputSchema）不在这里 —— M2 起它由
 * `server/shuan-mcp.mjs` 提供给 MCP，那里的工具名必须与这里逐一对应，
 * 由 `scripts/check-boundaries.mjs` 的 R8 守卫。
 * 原先这里的 params / example 是旧桥用来拼 prompt 的，已随 /ask 一起删除。
 */
export interface ToolSpec {
  name: string
  description: string
}

export interface ToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export interface ToolResult {
  id: string
  name: string
  ok: boolean
  /** 给模型看的文本（同时也是轨迹里显示的摘要） */
  content: string
  /** 追加给 UI 的结构化数据（可选） */
  meta?: Record<string, unknown>
}

/* ---------------- 动作 ---------------- */

/** 动作风险级别：read 不改数据 · write 可撤销 · destructive 需确认且不可撤销 */
export type ActionScope = 'read' | 'write' | 'destructive'

export type StewardAction =
  // 书籍字段
  | { kind: 'tag-books'; bookIds: string[]; tags: string[] }
  | { kind: 'untag-books'; bookIds: string[]; tags: string[] }
  | { kind: 'set-category'; bookIds: string[]; categoryId: string }
  /** 逐本设置分类（撤销「移动分类」用；每本可回不同分类） */
  | { kind: 'set-categories'; items: { bookId: string; categoryId: string }[] }
  | { kind: 'create-category'; name: string; bookIds?: string[] }
  | { kind: 'set-rating'; bookIds: string[]; rating: number }
  | { kind: 'set-progress'; bookIds: string[]; progress: number }
  // 批注
  | { kind: 'add-note'; bookId: string; quote: string; note?: string; color?: string }
  | { kind: 'update-note'; noteId: string; note: string }
  | { kind: 'delete-note'; noteId: string }
  // 删除（危险）
  | { kind: 'delete-books'; bookIds: string[] }
  // 只读的界面动作（注意：不接受任何「自动跳转」的动作，导航必须由用户自己点）
  | { kind: 'library.query'; search?: string; filters?: FilterRule[]; join?: FilterJoin; sort?: SortRule[]; groupBy?: GroupField }

export const ACTION_SCOPE: Record<StewardAction['kind'], ActionScope> = {
  'tag-books': 'write',
  'untag-books': 'write',
  'set-category': 'write',
  'set-categories': 'write',
  'create-category': 'write',
  'set-rating': 'write',
  'set-progress': 'write',
  'add-note': 'write',
  'update-note': 'write',
  'delete-note': 'destructive',
  'delete-books': 'destructive',
  'library.query': 'read',
}

export function actionScope(a: StewardAction): ActionScope {
  return ACTION_SCOPE[a.kind] ?? 'write'
}

/** 动作的人话标题（卡片与轨迹共用） */
export const ACTION_LABEL: Record<string, string> = {
  'tag-books': '打标签',
  'untag-books': '移除标签',
  'set-category': '移动分类',
  'set-categories': '逐本移动分类',
  'create-category': '新建分类',
  'set-rating': '设置评分',
  'set-progress': '设置进度',
  'add-note': '新增批注',
  'update-note': '修改批注',
  'delete-note': '删除批注',
  'delete-books': '删除书籍',
  'library.query': '执行筛选',
}

export interface StewardSuggestion {
  id: string
  kind: StewardAction['kind']
  title: string
  description: string
  payload: StewardAction
}

/** 模型用量（取自 DSH 会话日志的 tokenUsage / contextBreakdown） */
export interface TokenUsage {
  /** 未命中缓存的输入 tokens */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** 输入 + 输出（含缓存读）合计 */
  total: number
  systemTokens?: number
  toolsTokens?: number
  messageTokens?: number
  contextWindow?: number
  pressureTokens?: number
}

export type TrustMode = 'auto' | 'confirm'

export interface DriverReply {
  message?: string
  suggestions: StewardSuggestion[]
  /** 模型要求调用的只读工具（书案执行后再继续对话） */
  toolCalls: ToolCall[]
  /** 模型自己判断任务已完成 */
  done?: boolean
  /** 本次调用的真实 token 用量（桥从 DSH 会话日志回传） */
  usage?: TokenUsage | null
}

export interface AskOptions {
  ctx: StewardContext
  tools: ToolSpec[]
  /** 已执行的工具调用与结果（本轮） */
  observations: { name: string; args: string; ok: boolean; content: string }[]
  step: number
  signal?: AbortSignal
}

export interface AgentDriver {
  id: string
  name: string
  kind: 'mock' | 'dsh'
  /** 是否可实际调用（mock 恒为 true；dsh 取决于连接） */
  ready: boolean
  /**
   * 本地一步问答（只有 mock 驱动实现）。
   * dsh 驱动不走这条路：一轮对话由常驻会话承担（sendPrompt + SSE 事件流），
   * 工具调用、多步与用量都在 DSH 侧，书案不再驱动外部循环。
   */
  ask?(prompt: string, options: AskOptions): Promise<DriverReply>
}

import { accessFetch, isWeb, refreshAccess } from '@/platform/access'
import type {
  AgentDriver,
  AskOptions,
  DriverReply,
  StewardContext,
  StewardSuggestion,
  ToolCall,
  TokenUsage,
} from './types'

/* ============================================================
   驱动注册表
   - mock：规则引擎（离线可用），同样支持「工具循环」，便于离线验证
   - dsh：经本地桥调用真实 DeepSeek Harness（多步 + 工具 + 动作）
   ============================================================ */

let seq = 0
function sid(prefix: string): string {
  seq += 1
  return `${prefix}-${Date.now()}-${seq}`
}

/* ---------------- 工具 ---------------- */

function pick<T>(arr: T[], n: number): T[] {
  return arr.slice(0, n)
}

/* ---------------- 意图 → 建议（mock） ---------------- */

/**
 * 明确意图闸门：只有用户下达了指向具体对象的指令，才允许产出动作建议。
 * 提问、查询、评价、征询（能不能/要不要）以及「顺手整理」一律不给动作。
 */
export function hasExplicitIntent(prompt: string): boolean {
  const text = prompt.trim()
  if (!text) return false
  // 征询 / 提问：整句以问号结尾，或含「能不能 / 要不要 / 可以吗 / 你觉得 / 怎么 / 为什么」
  if (/[?？]$/.test(text)) return false
  if (/(能不能|能否|要不要|可以吗|好吗|行不行|你觉得|你认为|是不是|该怎么|怎么才能|为什么)/.test(text)) return false
  // 需要明确的祈使表达
  const imperative = /(帮我|帮我?把|请|给我|替我|把[^，。]{0,24}(整理|加|打|归|放|改|删|去掉|标记|移)|建一?个|创建|新建|排一?个|列一?个|整理成|做成|加上?标签|打上标签|改成|归入|归到|移到|删掉|删除|去掉|标记为|订阅|同步)/.test(text)
  return imperative
}

export function planSuggestions(prompt: string, ctx: StewardContext): StewardSuggestion[] {
  const out: StewardSuggestion[] = []
  // 没有明确意图 → 一条动作都不给（宁可先问一句）
  if (!hasExplicitIntent(prompt)) return out
  const has = (...words: string[]) => words.some((w) => prompt.includes(w))

  if (has('标签', '整理', '归档')) {
    const untagged = ctx.books.filter((b) => b.tags.length === 0)
    if (untagged.length > 0) {
      out.push({
        id: sid('sug'),
        kind: 'tag-books',
        title: '给未分类的书打上「待读」',
        description: `${Math.min(untagged.length, 6)} 本还没有任何标签（如 ${untagged[0].title}…）`,
        payload: { kind: 'tag-books', bookIds: pick(untagged, 6).map((b) => b.id), tags: ['待读'] },
      })
    }
  }

  if (has('评分', '打星')) {
    const unrated = ctx.books.filter((b) => !b.rating && b.progress >= 1)
    if (unrated.length > 0) {
      out.push({
        id: sid('sug'),
        kind: 'set-rating',
        title: '给读过的书补评分',
        description: `${Math.min(unrated.length, 8)} 本已读完但没有评分`,
        payload: { kind: 'set-rating', bookIds: pick(unrated, 8).map((b) => b.id), rating: 4 },
      })
    }
  }

  if (has('进度', '读完') && !has('计划')) {
    const reading = ctx.books.filter((b) => b.progress > 0 && b.progress < 1)
    if (reading.length > 0) {
      out.push({
        id: sid('sug'),
        kind: 'set-progress',
        title: '把在读的书标记为读完',
        description: `${reading.length} 本在读（${reading[0].title}…）`,
        payload: { kind: 'set-progress', bookIds: reading.map((b) => b.id), progress: 1 },
      })
    }
  }

  if (has('删掉这本书', '删除这本书', '删掉《')) {
    const target = ctx.books[0]
    if (target) {
      out.push({
        id: sid('sug'),
        kind: 'delete-books',
        title: `删除《${target.title}》`,
        description: '删除书籍不可撤销，需要你确认',
        payload: { kind: 'delete-books', bookIds: [target.id] },
      })
    }
  }

  if (has('筛选', '找出', '列出')) {
    const wantHighRating = has('评分', '高分', '四星', '4星')
    out.push({
      id: sid('sug'),
      kind: 'library.query',
      title: wantHighRating ? '在图书馆筛选：评分 ≥ 4' : '在图书馆筛选：未读',
      description: '直接给图书馆套上这套查询条件',
      payload: {
        kind: 'library.query',
        filters: wantHighRating
          ? [{ id: 'agent-rating', field: 'rating', op: 'gte', value: 4 }]
          : [{ id: 'agent-unread', field: 'progress', op: 'lte', value: 0 }],
        join: 'and',
        sort: [{ field: 'addedAt', dir: 'desc' }],
      },
    })
  }

  if (has('分类', '归档', '归类')) {
    const finished = ctx.books.filter((b) => b.progress >= 1)
    const uncategorized = finished.filter((b) => b.categoryId === 'uncategorized')
    const targets = uncategorized.length ? uncategorized : finished
    if (targets.length > 0 && ctx.categories.length > 1) {
      const cat = ctx.categories.find((c) => c.id !== 'uncategorized') ?? ctx.categories[0]
      out.push({
        id: sid('sug'),
        kind: 'set-category',
        title: `把读完的书归入「${cat.name}」`,
        description: `${Math.min(targets.length, 6)} 本已读完（含 ${targets[0].title}…）`,
        payload: { kind: 'set-category', bookIds: pick(targets, 6).map((b) => b.id), categoryId: cat.id },
      })
    }
  }

  return out
}

/* ---------------- 桥连接 ---------------- */

export function bridgeUrl(): string {
  if ((window as Window & { shuanDesktop?: unknown }).shuanDesktop) return '/bridge'
  if (isWeb()) return '/bridge'
  try {
    return localStorage.getItem('shuan.dshUrl') || 'http://127.0.0.1:8790'
  } catch {
    return 'http://127.0.0.1:8790'
  }
}

export interface BridgeHealth {
  ok: boolean
  version?: string
  /** 桥的前后端契约版本（1=旧 /ask；2=/api/prompt + SSE + 工具回执）。undefined = 旧进程 */
  api?: number
  error?: string
}

export async function checkDshHealth(): Promise<BridgeHealth> {
  try {
    const res = await accessFetch(`${bridgeUrl()}/health`)
    const data = await res.json()
    return { ok: !!data.ok, version: data.version, api: typeof data.api === 'number' ? data.api : undefined, error: undefined }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

/**
 * 前端需要的最低桥版本。
 * 2 = /api/prompt + SSE + 工具回执（M2）；3 = 常驻会话 + /api/usage（M3/M4）
 */
export const REQUIRED_BRIDGE_API = 3

/* ---------------- mock 驱动（离线也能演示工具循环） ---------------- */

/** mock 的工具计划：按意图决定要不要先查 */
function mockToolPlan(prompt: string, step: number, ctx: StewardContext): ToolCall[] {
  if (step > 1) return []
  if (/统计|多少本|分布|概览/.test(prompt)) {
    return [{ id: sid('call'), name: 'library.stats', args: {} }]
  }
  if (/缺|没有出版社|没有评分|数据不全|体检|检查/.test(prompt)) {
    return [
      { id: sid('call'), name: 'library.search', args: { filters: [{ field: 'publisher', op: 'empty' }] } },
      { id: sid('call'), name: 'library.search', args: { filters: [{ field: 'rating', op: 'empty' }] } },
    ]
  }
  if (/总结|讲了什么|第三章|第\d+章|内容|原文|引用/.test(prompt) || (/批注|笔记/.test(prompt) && /《.+》/.test(prompt))) {
    const book = /《([^》]+)》/.exec(prompt)?.[1]
    const target =
      ctx.books.find((b) => book && b.title.includes(book)) ??
      ctx.books.find((b) => b.hasContent)
    if (target) {
      // 带书名 + 批注/笔记：先读正文，再据此写批注
      const wantNote = /批注|笔记/.test(prompt)
      return [
        { id: sid('call'), name: 'book.content', args: { id: target.id, limit: 8 } },
        ...(wantNote ? [{ id: sid('call'), name: 'notes.list', args: { bookId: target.id, limit: 5 } }] : []),
      ]
    }
  }
  if (/批注|笔记/.test(prompt)) {
    return [{ id: sid('call'), name: 'notes.list', args: { limit: 10 } }]
  }
  return []
}

function mockAnswerWithTools(prompt: string, ctx: StewardContext, options: AskOptions): DriverReply {
  // 统一补上用量：示例驱动按上下文规模估算（真实用量由桥回传）
  const reply = mockAnswerInner(prompt, ctx, options)
  return { ...reply, usage: reply.usage ?? MOCK_USAGE(ctx) }
}

function mockAnswerInner(prompt: string, ctx: StewardContext, options: AskOptions): DriverReply {
  // 第二遍：根据工具结果作答
  const obs = options.observations
  if (obs.length > 0) {
    const joined = obs.map((o) => o.content).join('\n')
    if (/统计|多少本|分布|概览/.test(prompt)) {
      return { message: `书库统计如下：\n${joined.slice(0, 900)}`, suggestions: [], toolCalls: [] }
    }
    if (/缺|检查|体检/.test(prompt)) {
      const missingPublisher = /命中 (\d+)/.exec(obs[0]?.content ?? '')?.[1] ?? '?'
      const missingRating = /命中 (\d+)/.exec(obs[1]?.content ?? '')?.[1] ?? '?'
      return {
        message: `我查了一下：缺出版社的有 ${missingPublisher} 本，没有评分的有 ${missingRating} 本。需要我把缺出版社的书逐个补上（你告诉我出版社），或先给读完的书补个默认评分吗？`,
        suggestions: [],
        toolCalls: [],
      }
    }
    if (/总结|讲了什么|第\d*章|内容|原文|引用/.test(prompt)) {
      const quote = joined
        .split('\n')
        .find((l) => l.startsWith('[') && l.length > 24)
      return {
        message: `（示例管家）我读到的正文片段：${(quote ?? joined).slice(0, 160)}…\n真实模型接入后这里会是它的总结。`,
        suggestions: [],
        toolCalls: [],
      }
    }
    if (/批注|笔记/.test(prompt)) {
      const contentObs = options.observations.find((o) => o.name === 'book.content')
      const head = /《([^》]+)》共/.exec(contentObs?.content ?? '')?.[1]
      const quoteLine = (contentObs?.content ?? '')
        .split('\n')
        .find((l) => /^\[\d+\|/.test(l) && l.replace(/^\[\d+\|[^\]]+\]\s*/, '').length > 24)
      const quote = (quoteLine ?? '').replace(/^\[\d+\|[^\]]+\]\s*/, '').slice(0, 80)
      const target =
        ctx.books.find((b) => head && b.title.includes(head.slice(0, 10))) ??
        ctx.books.find((b) => /《([^》]+)》/.test(prompt) && b.title.includes(/《([^》]+)》/.exec(prompt)![1].slice(0, 10))) ??
        ctx.books.find((b) => b.hasContent)
      const suggestions =
        quote && target
          ? [
              {
                id: sid('sug'),
                kind: 'add-note' as const,
                title: `把《${target.title}》的要点整理成批注`,
                description: `引用：${quote.slice(0, 30)}…`,
                payload: {
                  kind: 'add-note' as const,
                  bookId: target.id,
                  quote,
                  note: '（示例管家整理）这是本次读到的要点。',
                  color: 'gold' as const,
                },
              },
            ]
          : []
      return {
        message: quote
          ? `我读了《${target?.title ?? ''}》，把其中一段整理成了批注（已按信任档处理）。`
          : `当前批注如下：\n${joined.slice(0, 400)}`,
        suggestions,
        toolCalls: [],
      }
    }
    return { message: `（示例管家）我查到的信息：\n${joined.slice(0, 600)}`, suggestions: [], toolCalls: [] }
  }

  const suggestions = planSuggestions(prompt, ctx)
  if (suggestions.length === 0) {
    return {
      message:
        '这条我没有读出明确的执行意图，所以先不动你的书库。需要我做点什么的话，说得具体一点，例如：\n· 帮我把哲学类的书整理成一个主题书单\n· 给「在读」的书排一个阅读计划\n· 给还没打标签的书加上「待读」',
      suggestions: [],
      toolCalls: [],
    }
  }
  return {
    message: `我梳理了书库（${ctx.stats.total} 本），给你 ${suggestions.length} 条建议，已按信任档处理。`,
    suggestions,
    toolCalls: [],
    usage: MOCK_USAGE(ctx),
  }
}

/** 示例驱动的用量：按上下文规模估算，便于离线核对界面（真实用量由桥回传） */
function MOCK_USAGE(ctx: StewardContext) {
  const books = ctx.books.length
  const input = 1200 + books * 46
  const output = 60 + books * 3
  return {
    input,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    total: input + output,
    systemTokens: 1130,
    toolsTokens: 680,
    messageTokens: input - 1130 - 680 > 0 ? input - 1130 - 680 : 0,
    contextWindow: 1_000_000,
    pressureTokens: input,
  }
}

const mockDriver: AgentDriver = {
  id: 'mock',
  name: '示例管家（规则）',
  kind: 'mock',
  ready: true,
  async ask(prompt: string, options: AskOptions): Promise<DriverReply> {
    await new Promise((r) => setTimeout(r, 260))
    const plan = mockToolPlan(prompt, options.step, options.ctx)
    if (plan.length > 0) {
      return { message: '', suggestions: [], toolCalls: plan, usage: MOCK_USAGE(options.ctx) }
    }
    return mockAnswerWithTools(prompt, options.ctx, options)
  },
}

/* ---------------- 新路径（M2）：只发用户消息，工具走 MCP ---------------- */

/** 桥回传的用量 → 书案的 TokenUsage（真实值，取自 DSH 会话日志） */
export interface RemoteReply {
  /** 本轮是否正常结束（false 时看 error） */
  completed: boolean
  error: string
  modelMs: number
}

/**
 * 把一轮用户消息交给桥上的**常驻会话**（M3）。
 * 会话由 sessionId 标识：同一个 id 的第二轮续在同一个 agent 上，因此模型有跨轮记忆。
 * 助手消息 / 工具调用 / 用量都不从这里返回 —— 它们随 SSE 的 session.event 实时到达
 * （见 modules/chat/session/dsh-events.ts 的映射）。本函数只等这一轮结束。
 */
export async function sendPrompt(sessionId: string, prompt: string, history = ''): Promise<RemoteReply> {
  const res = await accessFetch(`${bridgeUrl()}/api/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, prompt, history, requestId: crypto.randomUUID() }),
  })
  const data = await res.json().catch(() => null)
  if (isWeb()) void refreshAccess().catch(() => {})
  if (res.status === 404) {
    // 旧进程没有 /api/prompt：给出可操作的提示，而不是让它显示成一句 not found
    throw new Error('本地桥是旧版本（没有 /api/prompt 路由）：请在运行桥的终端按 Ctrl-C 后重新 `npm run agent`')
  }
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `桥请求失败（HTTP ${res.status}）。请确认已运行：npm run agent`)
  }
  return {
    completed: data.completed !== false,
    error: String(data.error ?? ''),
    modelMs: Number(data.modelMs ?? 0),
  }
}

export interface SessionUsage {
  /** 每次调用累计（未缓存输入 / 输出 / 缓存读 / 缓存写） */
  totals: TokenUsage | null
  /** 上下文占用与分解：ContextMeter 与用量芯片的「上下文 · …」行都用它 */
  context: TokenUsage | null
  /** DSH 生成的会话标题（首个提示词触发，可能晚于本轮到达） */
  title: string | null
}

/**
 * 读某个会话的用量与上下文分解。
 * 这些数只存在于 DSH 的投影缓存里（事件流里只有每次调用的 token 数），
 * M3 起按 sessionId 精确取文件，不再按 mtime 猜。
 */
export async function fetchUsage(sessionId: string): Promise<SessionUsage | null> {
  try {
    const res = await accessFetch(`${bridgeUrl()}/api/usage?sessionId=${encodeURIComponent(sessionId)}`)
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.ok || !data.usage) return null
    const u = data.usage
    const context: TokenUsage = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      systemTokens: u.breakdown?.systemTokens,
      toolsTokens: u.breakdown?.toolsTokens,
      messageTokens: u.breakdown?.messageTokens,
      contextWindow: u.context?.contextWindow,
      pressureTokens: u.context?.pressureTokens,
    }
    const hasContext = context.contextWindow != null || context.systemTokens != null
    return {
      totals: u.totals
        ? {
            input: Number(u.totals.uncachedInputTokens ?? 0),
            output: Number(u.totals.outputTokens ?? 0),
            cacheRead: Number(u.totals.cacheReadTokens ?? 0),
            cacheWrite: Number(u.totals.cacheWriteTokens ?? 0),
            total:
              Number(u.totals.uncachedInputTokens ?? 0) +
              Number(u.totals.cacheReadTokens ?? 0) +
              Number(u.totals.outputTokens ?? 0),
          }
        : null,
      context: hasContext ? context : null,
      title: typeof u.title === 'string' && u.title ? u.title : null,
    }
  } catch {
    return null
  }
}

/* ---------------- DSH 驱动 ---------------- */

/**
 * DeepSeek Harness：一轮对话由 M3 的常驻会话承担（sendPrompt + SSE 事件流），
 * 不经过驱动注册表的 ask() —— 因此这里只留描述符（驱动芯片与健康探测仍需要它）。
 */
const dshDriver: AgentDriver = {
  id: 'dsh',
  name: 'DeepSeek Harness',
  kind: 'dsh',
  ready: false,
}

const registry = new Map<string, AgentDriver>([
  [mockDriver.id, mockDriver],
  [dshDriver.id, dshDriver],
])

export function getDriver(id: string): AgentDriver | undefined {
  return registry.get(id)
}

export function listDrivers(): AgentDriver[] {
  return [...registry.values()].filter((driver) => !isWeb() || driver.kind === 'dsh')
}

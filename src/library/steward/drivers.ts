import type {
  AgentDriver,
  AskOptions,
  DriverReply,
  StewardAction,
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
  try {
    return localStorage.getItem('shuan.dshUrl') || 'http://127.0.0.1:8790'
  } catch {
    return 'http://127.0.0.1:8790'
  }
}

export async function checkDshHealth(): Promise<{ ok: boolean; version?: string; error?: string }> {
  try {
    const res = await fetch(`${bridgeUrl()}/health`)
    const data = await res.json()
    return { ok: !!data.ok, version: data.version, error: undefined }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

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

/* ---------------- DSH 驱动 ---------------- */

const dshDriver: AgentDriver = {
  id: 'dsh',
  name: 'DeepSeek Harness',
  kind: 'dsh',
  ready: false,
  async ask(prompt: string, options: AskOptions): Promise<DriverReply> {
    const res = await fetch(`${bridgeUrl()}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        context: options.ctx,
        tools: options.tools.map((t) => ({ name: t.name, description: t.description, params: t.params })),
        observations: options.observations,
        step: options.step,
        transcript: options.transcript.slice(-20),
      }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `桥请求失败（HTTP ${res.status}）。请确认已运行：npm run agent`)
    }
    const usage: TokenUsage | null = data.usage?.totals
      ? {
          input: Number(data.usage.totals.uncachedInputTokens ?? 0),
          output: Number(data.usage.totals.outputTokens ?? 0),
          cacheRead: Number(data.usage.totals.cacheReadTokens ?? 0),
          cacheWrite: Number(data.usage.totals.cacheWriteTokens ?? 0),
          total:
            Number(data.usage.totals.uncachedInputTokens ?? 0) +
            Number(data.usage.totals.cacheReadTokens ?? 0) +
            Number(data.usage.totals.outputTokens ?? 0),
          systemTokens: data.usage.breakdown?.systemTokens,
          toolsTokens: data.usage.breakdown?.toolsTokens,
          messageTokens: data.usage.breakdown?.messageTokens,
          contextWindow: data.usage.context?.contextWindow,
          pressureTokens: data.usage.context?.pressureTokens,
        }
      : null
    const toolCalls: ToolCall[] = Array.isArray(data.toolCalls)
      ? data.toolCalls
          .filter((c: { name?: string }) => typeof c?.name === 'string')
          .map((c: { name: string; args?: Record<string, unknown> }) => ({
            id: sid('call'),
            name: c.name,
            args: c.args ?? {},
          }))
      : []
    const suggestions: StewardSuggestion[] = Array.isArray(data.suggestions)
      ? data.suggestions.map(
          (s: { kind: string; title: string; description?: string; payload: StewardAction }) => ({
            id: sid('dsh'),
            kind: s.kind as StewardSuggestion['kind'],
            title: s.title,
            description: s.description ?? '',
            payload: s.payload,
          }),
        )
      : []
    return { message: data.message ?? '', suggestions, toolCalls, usage }
  },
}

const registry = new Map<string, AgentDriver>([
  [mockDriver.id, mockDriver],
  [dshDriver.id, dshDriver],
])

export function getDriver(id: string): AgentDriver | undefined {
  return registry.get(id)
}

export function listDrivers(): AgentDriver[] {
  return [...registry.values()]
}

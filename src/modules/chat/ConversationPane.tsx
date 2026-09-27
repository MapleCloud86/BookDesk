import { canConfigure, isWeb } from '@/platform/access'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import {
  Check,
  ChevronRight,
  Copy,
  NotebookPen,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  Wrench,
} from 'lucide-react'
import { useLibraryView } from '@/modules/library'
import { FORMAT_LABEL, type Book } from '@/modules/library'
import { useSession } from '@/modules/chat/session/store'
import { applyStewardAction } from '@/modules/agent'
import { runAgent } from '@/modules/agent'
import { ACTION_SCOPE, TOOLS, loadTrust } from '@/modules/agent'
import {
  REQUIRED_BRIDGE_API,
  checkDshHealth,
  fetchUsage,
  getDriver,
  listDrivers,
  sendPrompt,
} from '@/modules/agent'
import { StewardSettingsDialog } from '@/modules/agent'
import type { StewardAction, StewardSuggestion, TokenUsage } from '@/modules/agent'
import { ACTION_LABEL } from '@/modules/agent'
import {
  clampChatWidth,
  loadChatWidth,
  resolveChatWidth,
  saveChatWidth,
} from '@/platform/prefs'
import { cn } from '@/platform/utils'
import { Markdown } from './Markdown'
import { BookRef } from './BookRef'
import {
  activeMentionQuery,
  deleteTokenByKey,
  insertMention,
  parseMentions,
  resolveMentions,
} from './mentions'
import { Trajectory } from './Trajectory'
import { ContextMeter } from './ContextMeter'
import { isRunning, noteLocalUserMessage, setRunningSession, subscribeRunning } from './bridge-state'
import { settleStewardSuggestions, undoStewardBatch, type AutoItem } from './steward-actions'
import s from '@/app/shell.module.css'
import cv from './conversation.module.css'
import { useRenderProbe } from '@/platform/dev-profiler'

/* ============================================================
   对话主区：会话头部 + 视图 Tab（对话 / 上下文 / 轨迹）
   Agent 能力：只读工具循环 + 动作自动应用（删除类确认）+ 一键撤销
   ============================================================ */

const KIND_LABEL = ACTION_LABEL

/** 用量芯片 + 明细面板（对齐 DSH 的 token 用量 popover） */
function UsageChip({
  usage,
  id,
  open,
  onToggle,
}: {
  usage: TokenUsage
  id: string
  open: boolean
  onToggle: (id: string | null) => void
}) {
  const n = (v: number) => v.toLocaleString('en-US')
  const rows: [string, string][] = [
    ['输入（未缓存）', n(usage.input)],
    ['输出', n(usage.output)],
    ...(usage.cacheRead ? ([['缓存读', n(usage.cacheRead)]] as [string, string][]) : []),
    ...(usage.cacheWrite ? ([['缓存写', n(usage.cacheWrite)]] as [string, string][]) : []),
    ['合计', n(usage.total)],
  ]
  if (usage.systemTokens != null) {
    rows.push(['上下文 · 系统', n(usage.systemTokens)])
    rows.push(['上下文 · 工具', n(usage.toolsTokens ?? 0)])
    rows.push(['上下文 · 消息', n(usage.messageTokens ?? 0)])
  }
  if (usage.contextWindow) {
    rows.push(['上下文窗口', n(usage.contextWindow)])
  }

  return (
    <span className={cv.usageWrap}>
      <button
        className={cv.usageTrigger}
        aria-expanded={open}
        title="本次调用的 token 用量"
        onClick={() => onToggle(open ? null : id)}
      >
        <Sparkles className="size-3.5" />
        {n(usage.total)} tokens
      </button>
      {open && (
        <>
          <span className={cv.usageScrim} onClick={() => onToggle(null)} aria-hidden />
          <div className={cv.usagePanel} role="dialog" aria-label="token 用量">
            <div className={cv.usageTitle}>
              <span>本次用量</span>
              <span className={cv.usageTitleValue}>{n(usage.total)}</span>
            </div>
            <div className={cv.usageRule} />
            <dl className={cv.usageDetails}>
              {rows.map(([k, v]) => (
                <span key={k} style={{ display: 'contents' }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </span>
              ))}
            </dl>
          </div>
        </>
      )}
    </span>
  )
}

/**
 * 输入框镜像层：与 textarea 同排版，把 @《书名》 画成芯片。
 * 芯片用自然宽度（永不裁字），宽度差由 layout effect 用补偿外边距抹平：
 * 芯片宽 - 原文 token 宽的差值是常数（与书名长短无关，约 ±4px），
 * 因此补偿后后续文字的落点与 textarea 完全一致 → 光标不错位。
 */
function renderDraftMirror(
  text: string,
  widths: Map<string, number>,
): React.ReactNode[] {
  const marks = parseMentions(text)
  if (marks.length === 0) return [text]
  const out: React.ReactNode[] = []
  let last = 0
  marks.forEach((m, i) => {
    if (m.start > last) out.push(text.slice(last, m.start))
    out.push(
      <BookRef
        key={`draft-ref-${i}-${m.title}`}
        title={m.title}
        as="static"
        variant="token"
        fixedWidth={widths.get(`@《${m.title}》`)}
      />,
    )
    last = m.end
  })
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** 把普通文本按 @《书名》 切成「文本 + 书籍实体芯片」 */
function renderWithBookRefs(text: string): React.ReactNode[] {
  const marks = parseMentions(text)
  if (marks.length === 0) return [text]
  const out: React.ReactNode[] = []
  let last = 0
  marks.forEach((m, i) => {
    if (m.start > last) out.push(text.slice(last, m.start))
    out.push(<BookRef key={`ref-${i}-${m.title}`} title={m.title} />)
    last = m.end
  })
  if (last < text.length) out.push(text.slice(last))
  return out
}

function fmtDuration(ms?: number): string {
  if (ms == null) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`
}

function clock(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

type ViewTab = 'chat' | 'context' | 'trajectory'

const VIEW_TABS: { id: ViewTab; label: string }[] = [
  { id: 'chat', label: '对话' },
  { id: 'context', label: '上下文' },
  { id: 'trajectory', label: '轨迹' },
]

/** 流元素：DSH 的 flowItem —— 一次助手回合里的消息 / 工具行 / 卡片按顺序排列 */
type FlowItem =
  | { kind: 'user'; id: string; text: string }
  | {
      kind: 'assistant'
      id: string
      ts: number
      text: string
      durationMs?: number
      usage?: TokenUsage | null
    }
  | {
      kind: 'tool'
      id: string
      name: string
      args: Record<string, unknown>
      argsSummary: string
      status: 'running' | 'done'
      ok?: boolean
      resultSummary?: string
      resultFull?: string
    }
  | {
      kind: 'proposal'
      id: string
      pid: string
      /** 动作类型（主题/计划/…） */
      actionKind: string
      title: string
      description: string
      action: unknown
      status: string
      summary?: string
      destructive: boolean
    }
  | { kind: 'auto'; id: string; items: AutoItem[] }
  | { kind: 'undone'; id: string; count: number }
  | { kind: 'error'; id: string; text: string }
  | { kind: 'note'; id: string; text: string }

/** 书案内置工具（DSH 对自家 cordis_ 工具的写法：主色 + 500 字重） */
function isBuiltinTool(name: string): boolean {
  return /^(library|book|notes|session|ui)\./.test(name)
}

/** 工具参数摘要（DSH 工具行右侧那截灰字） */
function summarizeArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args ?? {})
  if (entries.length === 0) return ''
  return entries
    .map(([k, v]) => {
      const s = typeof v === 'string' ? v : JSON.stringify(v)
      return `${k}: ${String(s).length > 40 ? `${String(s).slice(0, 40)}…` : s}`
    })
    .join(' · ')
    .slice(0, 120)
}

export function ConversationPane({
  variant = 'full',
  pendingPrompt,
  onPendingConsumed,
  section = 'chat',
}: {
  variant?: 'full' | 'compact'
  pendingPrompt?: string | null
  onPendingConsumed?: () => void
  /** 当前页签（写进上下文，让模型知道用户在看哪里） */
  section?: string
}) {
  useRenderProbe('conversationPane')
  // 只订阅对话真正要显示/计算的两块数据；发送时用 getState() 取一次性快照
  const lib = useLibraryView()
  const session = useSession()
  const [tab, setTab] = useState<ViewTab>('chat')
  // 本轮是否运行中来自模块级订阅：它由 BridgeHost 的 session.status 与 send() 驱动，
  // 因此切页再回来仍是对的
  const busy = useSyncExternalStore(subscribeRunning, isRunning)
  /** 步数直接从事件推：最近一条带 step 的事件（切页重挂后也照样对） */
  const step = useMemo(() => {
    for (let i = session.events.length - 1; i >= 0; i -= 1) {
      const value = session.events[i].payload.step
      if (typeof value === 'number') return value
    }
    return 0
  }, [session.events])
  const [, setStep] = useState(0)
  const [input, setInput] = useState('')
  const [driverId, setDriverId] = useState(isWeb() ? 'dsh' : 'mock')
  const [dshState, setDshState] = useState<'unknown' | 'ok' | 'off'>('unknown')
  const [cfgOpen, setCfgOpen] = useState(false)
  const [openTool, setOpenTool] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  /** 输入框的 @ 书籍唤起 */
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const mirrorRef = useRef<HTMLDivElement>(null)

  /** 候选书籍：按标题 / 作者 / 标签匹配；空查询时给最近在读 */
  const mentionCandidates = useMemo(() => {
    const q = (mention?.query ?? '').trim().toLowerCase()
    const books = lib.state.books
    if (!q) {
      return [...books]
        .sort(
          (a, b) =>
            (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.addedAt - a.addedAt,
        )
        .slice(0, 8)
    }
    const scored = books
      .map((b) => {
        const title = b.title.toLowerCase()
        let score = -1
        if (title.startsWith(q)) score = 0
        else if (title.includes(q)) score = 1
        else if (b.author.toLowerCase().includes(q)) score = 2
        else if (b.tags.some((t) => t.toLowerCase().includes(q))) score = 3
        return { b, score }
      })
      .filter((x) => x.score >= 0)
      .sort((x, y) => x.score - y.score)
    return scored.slice(0, 8).map((x) => x.b)
  }, [lib.state.books, mention])

  /** 用 canvas 按 textarea 的真实字体量出每个 @《书名》 token 的宽度（芯片盒宽钉住它） */
  const measureTokens = (text: string): Map<string, number> => {
    const el = taRef.current
    const out = new Map<string, number>()
    if (!el) return out
    const cs = window.getComputedStyle(el)
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return out
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    for (const m of parseMentions(text)) {
      const raw = `@《${m.title}》`
      if (!out.has(raw)) out.set(raw, ctx.measureText(raw).width)
    }
    return out
  }

  const syncMention = (value: string, caret: number) => {
    const q = activeMentionQuery(value, caret)
    setMention(q)
    setMentionIndex(0)
  }

  const applyMention = (book: Book) => {
    if (!mention) return
    const el = taRef.current
    const caret = el?.selectionStart ?? input.length
    const { value, caret: next } = insertMention(input, caret, mention.start, book.title)
    setInput(value)
    setMention(null)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(next, next)
    })
  }
  const [usageOpen, setUsageOpen] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const autoSwitched = useRef(false)
  /** 旧版本桥只提醒一次（探测每 20s 一次） */
  const staleWarned = useRef(false)
  /** 会话级上下文读数（来自 /api/usage 的投影），供 ContextMeter 与用量芯片用 */
  const [contextUsage, setContextUsage] = useState<TokenUsage | null>(null)
  const driver = getDriver(driverId)
  const drivers = listDrivers()
  const ready = (id: string) => (id === 'mock' ? true : id === 'dsh' ? dshState === 'ok' : false)
  const connected = !!driver && ready(driver.id)
  const trust = useMemo(() => loadTrust(), [cfgOpen])

  // 探测本地桥
  useEffect(() => {
    let alive = true
    const probe = async () => {
      const h = await checkDshHealth()
      if (!alive) return
      // 桥可达 ≠ 可用：旧进程没有 /api/prompt 与 SSE，直接说清楚该怎么修
      const stale = h.ok && (h.api ?? 0) < REQUIRED_BRIDGE_API
      if (stale && !staleWarned.current) {
        staleWarned.current = true
        toast.warning('本地桥是旧版本，需要重启', {
          description: '在运行桥的终端按 Ctrl-C，再执行 npm run agent（已改为自动重启，之后不用再手动重启）',
          duration: 12000,
        })
      }
      setDshState(h.ok && !stale ? 'ok' : 'off')
      if (h.ok && !stale && !autoSwitched.current) {
        autoSwitched.current = true
        setDriverId('dsh')
      }
    }
    void probe()
    const t = window.setInterval(probe, 20000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [])

  // 外部（技能/引用）注入输入
  useEffect(() => {
    if (pendingPrompt) {
      setTab('chat')
      setInput(pendingPrompt)
      onPendingConsumed?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt])

  useEffect(() => {
    if (tab !== 'chat') return
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [session.events, busy, tab, step])

  // 正文列宽 = clamp(680, 对话列宽 * 0.64, 920)，与 DSH 一致；可拖两侧把手覆盖
  const [columnWidth, setColumnWidth] = useState(880)
  const [userWidth, setUserWidth] = useState<number | null>(() => loadChatWidth())
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ origin: number; latest: number; base: number; side: 'left' | 'right'; raf: number | null } | null>(null)
  const contentWidth = resolveChatWidth(columnWidth, userWidth)

  useEffect(() => {
    const el = listRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setColumnWidth(el.clientWidth))
    ro.observe(el)
    setColumnWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [tab])

  /** DSH outwardWidth()：以拖拽起点为基准，向外为正，居中列宽变化 2× */
  const outwardWidth = () => {
    const d = dragRef.current
    if (!d) return contentWidth
    const dx = d.latest - d.origin
    const outward = d.side === 'right' ? dx : -dx
    return clampChatWidth(d.base + outward * 2)
  }

  const onHandleDown = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    dragRef.current = {
      origin: e.clientX,
      latest: e.clientX,
      base: contentWidth,
      side: (el.dataset.side as 'left' | 'right') ?? 'right',
      raf: null,
    }
    setDragging(true)
    window.document.body.style.cursor = 'col-resize'
    window.document.body.style.userSelect = 'none'
  }

  const onHandleMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    // 无论是否拖拽：把指针 Y 写进 CSS 变量，指示长条跟随鼠标上下滑动
    const box = el.getBoundingClientRect()
    el.style.setProperty('--pointer-y', `${e.clientY - box.top}px`)
    const d = dragRef.current
    if (!d || !el.hasPointerCapture(e.pointerId)) return
    d.latest = e.clientX
    if (d.raf === null) {
      d.raf = requestAnimationFrame(() => {
        const cur = dragRef.current
        if (!cur) return
        cur.raf = null
        setUserWidth(outwardWidth())
      })
    }
  }

  const onHandleUp = () => {
    const d = dragRef.current
    dragRef.current = null
    setDragging(false)
    window.document.body.style.cursor = ''
    window.document.body.style.userSelect = ''
    if (!d) return
    if (d.latest === d.origin) return
    saveChatWidth(outwardWidth())
  }

  /** 把手在正文列与面板边缘之间还有位置时才可用 */
  const canResize = columnWidth - contentWidth >= 2 * 48 + 8

  const cycleDriver = () => {
    const usable = drivers.filter((d) => ready(d.id))
    if (usable.length === 0) {
      void checkDshHealth().then((h) => setDshState(h.ok ? 'ok' : 'off'))
      return
    }
    const i = usable.findIndex((d) => d.id === driverId)
    setDriverId(usable[(i + 1) % usable.length].id)
  }

  // 对话不绑定某一本书：批注一律看全库（本书视角请去阅读页 / 图书馆属性栏）
  const notes = useMemo(
    () => [...lib.state.annotations].sort((a, b) => b.createdAt - a.createdAt),
    [lib.state.annotations],
  )

  // 这两个动作链路已抽到 steward-actions（桥的工具处理器也用它，不再依赖本页挂载）
  const undoBatch = (items: { inverse: StewardAction | null }[]) => undoStewardBatch({ lib, session }, items)
  const settleSuggestions = (sugs: StewardSuggestion[]) => settleStewardSuggestions({ lib, session }, sugs)


  const send = async (raw: string) => {
    const text = raw.trim()
    if (!text || busy || !connected || !driver) return
    const mentioned = resolveMentions(text, lib.state.books)
    session.append('user.message', {
      text,
      mentions: mentioned
        .filter((m) => m.book)
        .map((m) => ({ id: m.book!.id, title: m.book!.title })),
    })
    // DSH 会回显这条消息；记一笔，收到回显时不再重复建行（见 bridge-state 的配对）
    noteLocalUserMessage()
    setInput('')
    setRunningSession(session.currentId())
    const mentionPrefix = mentioned.length
      ? `[提及书籍：${mentioned
          .map((m) => (m.book ? `${m.book.id}《${m.book.title}》` : `《${m.title}》(未找到)`))
          .join('、')}]\n`
      : ''
    // 工作台级对话：不带「当前正在读某本书」这种隐式绑定，
    // 需要某本书时由用户 @ 提及（显式意图）或让 Agent 用工具去查。
    const prompt = `${mentionPrefix}${text}`
    try {
      // M3：常驻会话。只发用户消息 + 会话 id；助手消息、工具调用、用量
      // 都由 DSH 的事件流经 SSE 回来（见 session/dsh-events.ts 的映射），
      // 这里只等这一轮结束。
      if (driver.kind === 'dsh') {
        // append 会懒建会话并同步 ref，所以紧接着问 id 一定拿得到
        const sessionId = session.currentId()
        if (!sessionId) throw new Error('无法确定会话 id')
        const history = isWeb() ? session.events.filter((event) => event.type === 'user.message' || event.type === 'assistant.message').slice(-24).map((event) => `${event.type === 'user.message' ? '用户' : '助手'}：${String(event.payload.text || '')}`).join('\n').slice(-12000) : ''
        const reply = await sendPrompt(sessionId, prompt, history)
        if (!reply.completed && reply.error) session.append('error', { message: reply.error })
        void refreshUsage(sessionId)
        return
      }
      const result = await runAgent({
        driverId: driver.id,
        prompt,
        state: lib.getState(),
        dispatch: lib.dispatch,
        contextExtra: {
          section,
          view: lib.state.view,
          events: session.events,
        },
        emit: (ev) => {
          if (ev.type === 'tool.call') {
            setStep(Number(ev.payload.step ?? 0))
            session.append('tool.call', {
              name: String(ev.payload.name ?? ''),
              args: ev.payload.args ?? {},
              step: ev.payload.step,
              startedAt: ev.payload.startedAt,
            })
          } else if (ev.type === 'tool.result') {
            session.append('tool.result', {
              name: String(ev.payload.name ?? ''),
              ok: !!ev.payload.ok,
              summary: String(ev.payload.summary ?? ''),
              content: String(ev.payload.content ?? ''),
              step: ev.payload.step,
              startedAt: ev.payload.startedAt,
              durationMs: ev.payload.durationMs,
            })
          } else if (ev.type === 'assistant.message') {
            session.append('assistant.message', {
              text: String(ev.payload.text ?? ''),
              step: ev.payload.step,
              startedAt: ev.payload.startedAt,
              durationMs: ev.payload.durationMs,
              modelMs: ev.payload.modelMs,
              usage: ev.payload.usage ?? null,
            })
          }
        },
      })
      settleSuggestions(result.suggestions)
      setStep(result.steps)
    } catch (err) {
      session.append('error', { message: String(err) })
    } finally {
      setRunningSession(null)
    }
  }

  const settle = (proposalId: string, action: unknown, ok: boolean) => {
    if (!ok) {
      session.updateProposal(proposalId, 'ignored')
      return
    }
    const a = action as StewardAction
    const applied = applyStewardAction(lib.getState(), lib.dispatch, a)
    session.updateProposal(proposalId, 'applied', applied.summary)
    session.append('batch.applied', {
      items: [
        {
          proposalId,
          kind: a.kind,
          title: ACTION_LABEL[a.kind] ?? '动作',
          summary: applied.summary,
          inverse: applied.inverse,
        },
      ],
      count: 1,
    })
    toast.success('建议已应用', {
      description: applied.summary,
      action: applied.inverse ? { label: '撤销', onClick: () => undoBatch([{ inverse: applied.inverse }]) } : undefined,
    })
  }

  /* ---------------- 桥的下行通道 ----------------
     一条 SSE 连接承担：工具调用（本页执行后回执）+ DSH 会话事件 + 会话状态。
     M3 起 tool.call / tool.result 由 DSH 的事件流带来，这里**不再自己写事件**，
     否则同一行会出现两遍。 */
  /**
   * 会话引用：refreshUsage 必须保持稳定身份。
   * 它曾经依赖整个 session 对象，而回填标题会改 sessions → session 身份变化 →
   * effect 重跑 → 再刷新 → 无限循环地打 /api/usage（实测几百次）。
   */
  const sessionRef = useRef(session)
  sessionRef.current = session
  /** 已经用 DSH 标题命名过的会话：只回填一次，之后用户改名不再被覆盖 */
  const titledSessions = useRef(new Set<string>())

  /** 本轮结束后刷新会话级用量与上下文分解（它们在 DSH 的投影里，不在事件里） */
  const refreshUsage = useCallback(async (sessionId: string) => {
    const usage = await fetchUsage(sessionId)
    if (!usage) return
    setContextUsage(usage.context)
    // DSH 生成的标题（首个提示词触发，可能晚于本轮）：只回填一次
    if (usage.title && !titledSessions.current.has(sessionId)) {
      titledSessions.current.add(sessionId)
      sessionRef.current.renameSession(sessionId, usage.title)
    }
  }, [])

  // 切会话：取回该会话的上下文读数（callId→工具名 的配对状态由 BridgeHost 清理）
  useEffect(() => {
    setContextUsage(null)
    const id = session.activeId
    if (id) void refreshUsage(id)
  }, [session.activeId, refreshUsage])

  /** 事件流 → 流元素（tool.call 与紧随的 tool.result 合并成一行） */
  const flow = useMemo<FlowItem[]>(() => {
    const items: FlowItem[] = []
    const pending: Record<string, number> = {}

    for (const ev of session.events) {
      switch (ev.type) {
        case 'user.message':
          items.push({ kind: 'user', id: ev.id, text: String(ev.payload.text ?? '') })
          break
        case 'assistant.message': {
          const text = String(ev.payload.text ?? '')
          if (!text) break
          items.push({
            kind: 'assistant',
            id: ev.id,
            ts: ev.ts,
            text,
            durationMs: typeof ev.payload.durationMs === 'number' ? ev.payload.durationMs : undefined,
            usage: (ev.payload.usage as TokenUsage | null) ?? null,
          })
          break
        }
        case 'tool.call': {
          const name = String(ev.payload.name ?? '')
          const args = (ev.payload.args ?? {}) as Record<string, unknown>
          items.push({
            kind: 'tool',
            id: ev.id,
            name,
            args,
            argsSummary: summarizeArgs(args),
            status: 'running',
          })
          const key = `${name}#${String(ev.payload.step ?? '')}`
          pending[key] = (pending[key] ?? 0) + 1
          break
        }
        case 'tool.result': {
          const name = String(ev.payload.name ?? '')
          const key = `${name}#${String(ev.payload.step ?? '')}`
          // 找到最近一个还没结果的同名工具行
          for (let i = items.length - 1; i >= 0; i--) {
            const it = items[i]
            if (it.kind === 'tool' && it.name === name && it.status === 'running') {
              it.status = 'done'
              it.ok = !!ev.payload.ok
              it.resultSummary = String(ev.payload.summary ?? '').replace(/\s+/g, ' ').slice(0, 160)
              it.resultFull = String(ev.payload.content ?? '')
              break
            }
          }
          void key
          break
        }
        case 'proposal.create':
          items.push({
            kind: 'proposal',
            id: ev.id,
            pid: String(ev.payload.proposalId ?? ev.id),
            actionKind: String(ev.payload.kind ?? ''),
            title: String(ev.payload.title ?? ''),
            description: String(ev.payload.description ?? ''),
            action: ev.payload.action,
            status: String(ev.payload.status ?? 'pending'),
            summary: ev.payload.summary ? String(ev.payload.summary) : undefined,
            destructive: !!ev.payload.destructive,
          })
          break
        case 'batch.applied':
          items.push({
            kind: 'auto',
            id: ev.id,
            items: (ev.payload.items ?? []) as AutoItem[],
          })
          break
        case 'batch.undone':
          items.push({ kind: 'undone', id: ev.id, count: Number(ev.payload.count ?? 0) })
          break
        case 'error':
          items.push({ kind: 'error', id: ev.id, text: String(ev.payload.message ?? '出错了') })
          break
        default:
          break
      }
    }
    // 事件里的 usage 只有每次调用的 token 数；上下文分解（系统/工具/消息 + 窗口）
    // 只存在于 DSH 的投影里，因此把它并到「最后一条助手消息」上——
    // 这样用量芯片的「上下文 · 系统/工具/消息」「上下文窗口」几行照旧有数。
    // 只并入这五个字段，绝不覆盖事件里更精确的 token 计数。
    if (contextUsage) {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        const item = items[i]
        if (item.kind !== 'assistant') continue
        item.usage = {
          ...(item.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }),
          systemTokens: contextUsage.systemTokens,
          toolsTokens: contextUsage.toolsTokens,
          messageTokens: contextUsage.messageTokens,
          contextWindow: contextUsage.contextWindow,
          pressureTokens: contextUsage.pressureTokens,
        }
        break
      }
    }
    return items
  }, [session.events, contextUsage])

  const batches = session.events.filter((e) => e.type === 'batch.applied')

  return (
    <div className={cn('dsh-surface', s.conv, variant === 'compact' && s.convCompact)}>
      <header className={s.convHeader}>
        <div className={s.titleRow}>
          {variant === 'full' ? (
            <input
              className={s.titleInput}
              value={session.active?.title ?? ''}
              onChange={(e) => session.active && session.renameSession(session.active.id, e.target.value)}
              placeholder="会话标题"
              title="点击可重命名会话"
            />
          ) : (
            <span className={s.crumbCurrent}>{session.active?.title ?? '新的对话'}</span>
          )}

          <div className={s.headerActions}>
            {variant === 'full' && canConfigure() && (
              <button
                className={cn(s.trustChip, trust.mode === 'auto' ? s.trustAuto : s.trustConfirm)}
                title="信任档：默认逐条确认，删除类需确认（点击打开华安设置）"
                onClick={() => setCfgOpen(true)}
              >
                <ShieldCheck className="size-3.5" />
                {trust.mode === 'auto' ? '自动应用' : '逐条确认'}
              </button>
            )}

            {variant === 'full' ? (
              drivers.map((d) => {
                const off = d.kind === 'dsh' && dshState === 'off'
                return (
                  <button
                    key={d.id}
                    className={cn(s.driver, driverId === d.id && s.driverOn, !ready(d.id) && s.driverOff)}
                    onClick={() => {
                      if (d.id === 'dsh') {
                        if (dshState === 'ok') setDriverId('dsh')
                        else
                          void checkDshHealth().then((h) => {
                            setDshState(h.ok ? 'ok' : 'off')
                            if (h.ok) setDriverId('dsh')
                            else toast.error('本地桥未连接：请先运行 npm run agent')
                          })
                      } else setDriverId(d.id)
                    }}
                    title={off ? `${d.name} · 未连接（点击重试）` : d.name}
                  >
                    {off ? `${d.name} · 离线` : d.name}
                  </button>
                )
              })
            ) : (
              <button
                className={cn(s.driver, s.driverOn, !connected && s.driverOff)}
                title="Agent 驱动（点击切换）"
                onClick={cycleDriver}
              >
                {driver?.name ?? '未连接'}
              </button>
            )}

            {variant === 'full' && (
              <button className={s.iconAction} title="清空轨迹" onClick={session.clearEvents}>
                <Trash2 className="size-4" />
              </button>
            )}
            {canConfigure() && <button className={s.iconAction} title="华安设置" onClick={() => setCfgOpen(true)}>
              <Settings className="size-4" />
            </button>}
          </div>
        </div>

        {variant === 'full' && (
          <div className={s.tabs} role="tablist" aria-label="会话视图">
            {VIEW_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={cn(s.tab, tab === t.id && s.tabActive)}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {tab === 'chat' && (
        <>
          <div
            className={cn('dsh-surface', cv.area)}
            style={{
              ['--cv-column' as string]: `${columnWidth}px`,
              ['--cv-user-width' as string]: `${contentWidth}px`,
            }}
          >
            {canResize && variant === 'full' && (
              <>
                {(['left', 'right'] as const).map((side) => (
                  <div
                    key={side}
                    className={cv.widthHandle}
                    data-side={side}
                    data-dragging={dragging || undefined}
                    title="拖动调整对话正文宽度"
                    onPointerDown={onHandleDown}
                    onPointerMove={onHandleMove}
                    onPointerUp={onHandleUp}
                    onPointerCancel={onHandleUp}
                  />
                ))}
              </>
            )}
            <div className={cv.scroll} ref={listRef}>
              <div className={cv.column}>
                {session.events.length === 0 && (
                  <div className={cv.welcome}>
                    <span className={cv.welcomeMark}>
                      <Sparkles className="size-5" />
                    </span>
                    <p>
                      我是华安，你的读书管家。我能<b>查书库</b>（全字段元数据、批注、正文分页搜索），
                      能<b>改书库</b>（主题 / 计划 / 标签 / 分类 / 评分 / 收藏 / 进度 / 批注），
                      也能帮你读正文。默认逐条确认，你点了「应用」才落地，删除类还会再问一次。
                    </p>
                    <p className={cv.welcomeHint}>
                      试试：「统计一下书库，再看看哪些书缺出版社」「把《…》里的要点整理成批注」
                    </p>
                  </div>
                )}

                {flow.map((item) => {
                  switch (item.kind) {
                    case 'user':
                      return (
                        <div key={item.id} className={cv.userRow}>
                          <div className={cv.userStack}>
                            <div className={cv.bubble}>{renderWithBookRefs(item.text)}</div>
                          </div>
                        </div>
                      )

                    case 'assistant':
                      return (
                        <div key={item.id} className={cv.assistant}>
                          <Markdown text={item.text} />
                          <div className={cv.actions}>
                            <button
                              className={cv.action}
                              title="复制"
                              onClick={() => {
                                void navigator.clipboard?.writeText(item.text)
                                setCopiedId(item.id)
                                window.setTimeout(() => setCopiedId(null), 1200)
                              }}
                            >
                              {copiedId === item.id ? (
                                <Check className="size-[15px]" />
                              ) : (
                                <Copy className="size-[15px]" />
                              )}
                            </button>
                            {item.usage && (
                              <UsageChip usage={item.usage} id={item.id} open={usageOpen === item.id} onToggle={setUsageOpen} />
                            )}
                            {item.durationMs != null && (
                              <span className={cv.actionMeta}>用时 {fmtDuration(item.durationMs)}</span>
                            )}
                            <span className={cv.actionMeta}>{clock(item.ts)}</span>
                          </div>
                        </div>
                      )

                    case 'tool':
                      return (
                        <div key={item.id} className={cv.tool} data-state={item.status} data-open={openTool === item.id}>
                          <button
                            className={cv.toolRow}
                            onClick={() => setOpenTool(openTool === item.id ? null : item.id)}
                          >
                            <span className={cv.toolLeading}>
                              {item.status === 'done' ? (
                                <ChevronRight className={cn('size-4', cv.toolChevron)} />
                              ) : (
                                <Wrench className="size-[15px]" />
                              )}
                            </span>
                            <span className={cv.toolTitle} data-builtin={isBuiltinTool(item.name)}>
                              {item.name}
                            </span>
                            <span className={cv.toolSep} />
                            <span className={cv.toolSummary} data-error={item.ok === false}>
                              {item.argsSummary}
                              {item.status === 'done' && item.resultSummary ? ` · ${item.resultSummary}` : ''}
                            </span>
                          </button>
                          {openTool === item.id && (
                            <div className={cv.toolBody}>
                              <pre className={cv.toolBodyPre}>
                                {`参数：${JSON.stringify(item.args, null, 2)}\n\n${item.resultFull ?? '（等待结果）'}`}
                              </pre>
                            </div>
                          )}
                        </div>
                      )

                    case 'auto':
                      return (
                        <div key={item.id} className={cn(cv.card, cv.cardAuto)}>
                          <div className={cn(cv.cardStrip, cv.cardStripAuto)}>
                            <span className={cv.cardDot} />
                            <span className={cv.cardStripTitle}>{item.items.length} 项已自动生效</span>
                          </div>
                          <div className={cv.cardBody}>
                            <ul className={cv.cardList}>
                              {item.items.map((it, i) => (
                                <li key={i}>
                                  <b>{it.title}</b>：{it.summary}
                                </li>
                              ))}
                            </ul>
                            <div className={cv.cardActions}>
                              <button
                                className={cv.btn}
                                disabled={!item.items.some((i) => i.inverse)}
                                onClick={() => undoBatch(item.items)}
                              >
                                <Undo2 className="size-3.5" />
                                撤销这一批
                              </button>
                            </div>
                          </div>
                        </div>
                      )

                    case 'undone':
                      return (
                        <div key={item.id} className={cv.stopped}>
                          已撤销 {item.count} 项
                        </div>
                      )

                    case 'proposal': {
                      const danger = item.destructive
                      return (
                        <div
                          key={item.id}
                          className={cn(cv.card, danger ? cv.cardDanger : cv.cardWarn)}
                        >
                          <div
                            className={cn(
                              cv.cardStrip,
                              danger ? cv.cardStripDanger : undefined,
                            )}
                          >
                            <span className={cv.cardDot} />
                            <span className={cv.cardStripTitle}>
                              {danger ? '需要你确认' : '待确认动作'} · {KIND_LABEL[item.actionKind] ?? '动作'}
                            </span>
                          </div>
                          <div className={cv.cardBody}>
                            <p className={cv.cardDesc}>
                              <b>{item.title}</b>
                              {item.description ? ` — ${item.description}` : ''}
                            </p>
                            {item.status === 'pending' ? (
                              <div className={cv.cardActions}>
                                <button className={cn(cv.btn, cv.btnPrimary)} onClick={() => settle(item.pid, item.action, true)}>
                                  <Check className="size-3.5" />
                                  应用
                                </button>
                                <button className={cv.btn} onClick={() => settle(item.pid, item.action, false)}>
                                  忽略
                                </button>
                              </div>
                            ) : (
                              <p className={cv.resolved}>
                                {item.status === 'applied'
                                  ? `✓ 已应用${item.summary ? `：${item.summary}` : ''}`
                                  : '已忽略'}
                              </p>
                            )}
                          </div>
                        </div>
                      )
                    }

                    case 'error':
                      return (
                        <div key={item.id} className={cv.error}>
                          <span>{item.text}</span>
                        </div>
                      )

                    case 'note':
                      return (
                        <div key={item.id} className={cv.stopped}>
                          {item.text}
                        </div>
                      )
                  }
                })}

                {busy && (
                  <span className={cv.shimmer}>
                    {step > 1 ? `正在查书库…（第 ${step} 步）` : '华安思考中…'}
                  </span>
                )}
              </div>
            </div>

            <div className={cv.composerWrap}>
              <div className={cv.composer}>
                <div className={cv.composerField}>
                  {/* 镜像层：与 textarea 同字体同排版，把 @《书名》 画成芯片 */}
                  <div className={cv.composerMirror} aria-hidden ref={mirrorRef}>
                    {renderDraftMirror(input, measureTokens(input))}
                    {'\n'}
                  </div>
                  <textarea
                    ref={taRef}
                    className={cv.textarea}
                    rows={variant === 'compact' ? 2 : 3}
                    placeholder={
                      connected
                        ? '输入 @ 引用书籍；Enter 发送，Shift+Enter 换行'
                        : isWeb() ? 'AI 暂不可用，请稍后重试' : '华安未连接（示例驱动）'
                    }
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value)
                      syncMention(e.target.value, e.target.selectionStart ?? e.target.value.length)
                    }}
                    onScroll={(e) => {
                      const el = e.currentTarget
                      if (mirrorRef.current) {
                        mirrorRef.current.scrollTop = el.scrollTop
                        mirrorRef.current.scrollLeft = el.scrollLeft
                      }
                    }}
                    onClick={(e) =>
                      syncMention(
                        (e.target as HTMLTextAreaElement).value,
                        (e.target as HTMLTextAreaElement).selectionStart ?? 0,
                      )
                    }
                    onKeyDown={(e) => {
                      // 芯片整体删除：退格 / Delete 命中 @《书名》 时一次删掉整块
                      const native = e.nativeEvent as KeyboardEvent
                      if (
                        (e.key === 'Backspace' || e.key === 'Delete') &&
                        !native.isComposing
                      ) {
                        const el = e.currentTarget
                        const start = el.selectionStart ?? 0
                        const end = el.selectionEnd ?? start
                        const next = deleteTokenByKey(
                          input,
                          start,
                          end,
                          e.key === 'Backspace' ? 'backspace' : 'delete',
                        )
                        if (next) {
                          e.preventDefault()
                          setInput(next.value)
                          setMention(null)
                          requestAnimationFrame(() => {
                            el.setSelectionRange(next.caret, next.caret)
                          })
                          return
                        }
                      }
                      if (mention && mentionCandidates.length > 0) {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault()
                          setMentionIndex((i) => (i + 1) % mentionCandidates.length)
                          return
                        }
                        if (e.key === 'ArrowUp') {
                          e.preventDefault()
                          setMentionIndex(
                            (i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length,
                          )
                          return
                        }
                        if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault()
                          applyMention(mentionCandidates[mentionIndex] ?? mentionCandidates[0])
                          return
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          setMention(null)
                          return
                        }
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void send(input)
                      }
                    }}
                  />
                </div>

                {/* @ 唤起：候选书籍（对齐 DSH 的触发菜单） */}
                {mention && (
                  <div className={cv.mentionMenu} role="listbox" aria-label="引用书籍">
                    <div className={cv.mentionSection}>
                      {mention.query ? `匹配「${mention.query}」的书籍` : '最近在读'}
                    </div>
                    <div className={cv.mentionViewport}>
                      {mentionCandidates.length === 0 && (
                        <div className={cv.mentionEmpty}>书库里没有匹配的书籍</div>
                      )}
                      {mentionCandidates.map((b, i) => (
                        <button
                          key={b.id}
                          role="option"
                          aria-selected={i === mentionIndex}
                          data-active={i === mentionIndex}
                          className={cv.mentionItem}
                          onMouseEnter={() => setMentionIndex(i)}
                          onClick={() => applyMention(b)}
                        >
                          <span
                            className={cv.mentionIcon}
                            style={b.cover.image ? undefined : { background: b.cover.gradient ?? b.cover.color }}
                          >
                            {b.cover.image ? <img src={b.cover.image} alt="" /> : b.cover.glyph}
                          </span>
                          <span className={cv.mentionName}>《{b.title}》</span>
                          <span className={cv.mentionDesc}>
                            {b.author || '佚名'}
                            {b.tags.length ? ` · ${b.tags.slice(0, 2).join(' / ')}` : ''}
                          </span>
                          <span className={cv.mentionTrailing}>{FORMAT_LABEL[b.format]}</span>
                        </button>
                      ))}
                    </div>
                    <div className={cv.mentionHint}>
                      <kbd>↑</kbd>
                      <kbd>↓</kbd>
                      选择
                      <kbd>Enter</kbd>
                      插入
                      <kbd>Esc</kbd>
                      关闭
                    </div>
                  </div>
                )}
                <div className={cv.composerBar}>
                  <span className={cv.composerHint}>
                    {session.events.length > 0 ? `${session.events.length} 条事件` : '新会话'}
                    {variant === 'full' && userWidth != null && (
                      <button
                        className={cv.widthReset}
                        title="恢复自适应宽度"
                        onClick={() => {
                          setUserWidth(null)
                          saveChatWidth(null)
                        }}
                      >
                        宽度 {contentWidth}px · 自适应
                      </button>
                    )}
                    {batches.length > 0 && (
                      <button
                        className={cv.actionLabel}
                        style={{ marginLeft: 8 }}
                        onClick={() =>
                          undoBatch(
                            batches.flatMap((b) => (b.payload.items ?? []) as AutoItem[]),
                          )
                        }
                      >
                        撤销全部自动应用
                      </button>
                    )}
                  </span>
                  {/* 上下文占用环：发送按钮左侧（对齐 DSH 的 ContextMeter） */}
                  <ContextMeter events={session.events} context={contextUsage} />
                  <button
                    className={cv.send}
                    disabled={!input.trim() || busy || !connected}
                    title="发送"
                    onClick={() => void send(input)}
                  >
                    <Send className="size-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'context' && (
        <div className={s.viewBody}>
          <section className={s.vSection}>
            <div className={s.vTitle}>当前上下文</div>
            <div className={s.vEmpty}>
              工作台级对话——不绑定某一本书；需要时在输入框用 @ 提及书籍，或让我去书库查。
            </div>
            <div className={s.vRow}>
              <NotebookPen className="size-4" />
              <span className={s.vRowLabel}>全部批注</span>
              <span className={s.vRowMeta}>{notes.length}</span>
            </div>
            {notes.slice(0, 4).map((n) => (
              <div key={n.id} className={s.vQuote} title={n.quote}>
                {n.quote}
              </div>
            ))}
          </section>

          <section className={s.vSection}>
            <div className={s.vTitle}>
              Agent 能力
              <span className={s.vTitleMeta}>{trust.mode === 'auto' ? '自动应用' : '逐条确认'}</span>
            </div>
            <div className={s.vRow}>
              <Wand2 className="size-4" />
              <span className={s.vRowLabel}>
                只读工具 {TOOLS.length} 个 · 动作 {Object.keys(ACTION_SCOPE).length} 种
              </span>
              <span className={s.vRowMeta}>删除类需确认</span>
            </div>
            {/* 名单也从常量派生，避免与实现脱节 */}
            <div className={s.vEmpty}>{TOOLS.map((t) => t.name).join(' · ')}</div>
          </section>
        </div>
      )}

      {tab === 'trajectory' && <Trajectory events={session.events} />}

      {canConfigure() && <StewardSettingsDialog open={cfgOpen} onOpenChange={setCfgOpen} />}
    </div>
  )
}

export type { StewardSuggestion }

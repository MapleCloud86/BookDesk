import { accessFetch, streamIdentity } from '@/platform/access'
import { bridgeUrl } from '@/modules/agent'
import type { DshEvent } from './session/dsh-events'

/* ============================================================
   桥的下行通道（M3）
   一条 SSE 连接承担三件事：
     tool.request     模型要调工具 → 本页执行后回执（书库数据在 IndexedDB 里）
     session.event    DSH 的会话事件（助手消息 / 工具调用 / 用量）→ 交给会话层映射
     session.status   会话 idle / running
   「怎么执行、怎么落库」都由 chat 注册进来（setToolHandler / setSessionHandlers），
   这样 agent 模块不必反向依赖 chat 的 store。
   ============================================================ */

export interface ToolReply {
  ok: boolean
  /** 给模型看的文本（同时也是轨迹里的摘要） */
  content?: string
  error?: string
}

export type ToolHandler = (name: string, args: Record<string, unknown>) => Promise<ToolReply>

export interface SessionHandlers {
  onEvent: (sessionId: string, event: DshEvent) => void
  onStatus: (sessionId: string, status: string) => void
  onBridgeError?: (message: string) => void
}

let toolHandler: ToolHandler | null = null
let sessionHandlers: SessionHandlers | null = null
let source: EventSource | null = null

/** 注册/注销工具处理器（由对话主区在挂载期提供） */
export function setToolHandler(next: ToolHandler | null): void {
  toolHandler = next
}

/** 注册/注销会话事件处理（由对话主区在挂载期提供） */
export function setSessionHandlers(next: SessionHandlers | null): void {
  sessionHandlers = next
}

/**
 * 连上桥的下行通道。EventSource 自带断线重连，因此桥重启后无需人工干预。
 * @returns 清理函数
 */
export function connectBridgeStream(onStatus?: (status: 'open' | 'error') => void): () => void {
  const base = bridgeUrl()
  const es = new EventSource(`${base}/api/stream${streamIdentity()}`)
  source = es
  es.addEventListener('open', () => onStatus?.('open'))
  es.addEventListener('error', () => onStatus?.('error'))
  es.addEventListener('tool.request', (event) => {
    void runToolRequest(base, event as MessageEvent)
  })
  es.addEventListener('session.event', (event) => {
    const payload = parse<{ sessionId?: string; event?: DshEvent }>(event as MessageEvent)
    if (payload?.sessionId && payload.event) sessionHandlers?.onEvent(payload.sessionId, payload.event)
  })
  es.addEventListener('session.status', (event) => {
    const payload = parse<{ sessionId?: string; status?: string }>(event as MessageEvent)
    if (payload?.sessionId && payload.status) sessionHandlers?.onStatus(payload.sessionId, payload.status)
  })
  es.addEventListener('bridge.error', (event) => {
    const payload = parse<{ message?: string }>(event as MessageEvent)
    if (payload?.message) sessionHandlers?.onBridgeError?.(payload.message)
  })
  return () => {
    es.close()
    if (source === es) source = null
  }
}

function parse<T>(event: MessageEvent): T | null {
  try {
    return JSON.parse(event.data) as T
  } catch {
    return null
  }
}

async function runToolRequest(base: string, event: MessageEvent): Promise<void> {
  const payload = parse<{ callId?: string; name?: string; args?: unknown }>(event)
  const callId = String(payload?.callId ?? '')
  if (!callId) return

  const reply = async (result: ToolReply) => {
    try {
      await accessFetch(`${base}/api/tool-result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId, ...result }),
      })
    } catch {
      /* 桥已退出：等待方会自行超时，这里无事可做 */
    }
  }

  const active = toolHandler
  if (!active) {
    await reply({ ok: false, error: '书案页面尚未就绪（工具处理器未注册）' })
    return
  }
  try {
    const result = await active(String(payload?.name ?? ''), (payload?.args ?? {}) as Record<string, unknown>)
    await reply(result)
  } catch (error) {
    await reply({ ok: false, error: String((error as Error)?.message ?? error) })
  }
}

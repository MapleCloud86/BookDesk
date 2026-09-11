import type { TokenUsage } from '@/modules/agent'
import type { SessionEventType } from './types'

/* ============================================================
   DSH 会话事件 → 书案事件（M3）

   M3 之后「助手消息 / 工具调用 / 用量」的权威来源是 DSH 的会话事件流：
   桥把每条落库事件经 SSE 原样下发，在这里映射成书案的事件模型，
   于是轨迹、对话区、用量芯片都不必改动（字段名刻意对齐 FlowItem 的取值）。

   字段对照（dsh-session 的事件信封是 {type, seq, time, data}）：
     user/message      → user.message      回显；与本地先行 append 的那条配对
     assistant/message → assistant.message 每个 step 一条（多步时的中间说明也保留）
     tool/call         → tool.call         arguments 是未解析的原始 JSON 字符串
     tool/result       → tool.result       不带工具名，靠 callId 与前一条配对
     turn/end          → error（仅当 reason.kind === 'error'）
   其余事件（turn/start、step/*、assistant/chunk、request/* 等）不入书案事件流。
   ============================================================ */

export interface DshEvent {
  type: string
  seq: number
  time: number
  data?: Record<string, unknown>
}

export interface MappedEvent {
  type: SessionEventType
  payload: Record<string, unknown>
}

/** tool/result 只带 callId，工具名要在 tool/call 时记下来 */
const toolNames = new Map<string, string>()

export function resetDshEventMapping(): void {
  toolNames.clear()
}

type Block = { type?: string; text?: string }

function textOf(blocks: unknown): string {
  if (!Array.isArray(blocks)) return ''
  return (blocks as Block[])
    .filter((b) => b?.type === 'text')
    .map((b) => String(b.text ?? ''))
    .join('')
}

/** 事件里的 usage 是每次调用的真实计数：inputTokens = 未缓存输入 */
function usageFromEvent(usage: unknown): TokenUsage | null {
  if (!usage || typeof usage !== 'object') return null
  const u = usage as Record<string, unknown>
  const input = Number(u.inputTokens ?? 0)
  const cacheRead = Number(u.cacheReadTokens ?? 0)
  const output = Number(u.outputTokens ?? 0)
  return {
    input,
    output,
    cacheRead,
    cacheWrite: Number(u.cacheWriteTokens ?? 0),
    total: Number(u.totalTokens ?? input + cacheRead + output),
    // 上下文分解（系统/工具/消息 + 窗口）不在事件里，由 /api/usage 的投影读数补
  }
}

export function mapDshEvent(ev: DshEvent): MappedEvent | null {
  const d = (ev.data ?? {}) as Record<string, any>
  switch (ev.type) {
    case 'user/message':
      return { type: 'user.message', payload: { text: textOf(d.content), dshSeq: ev.seq } }

    case 'assistant/message': {
      const text = textOf(d.message?.content)
      // 只带 usage、没有文本的 assistant/message（收口事件）不建行
      if (!text) return null
      return {
        type: 'assistant.message',
        payload: {
          text,
          step: d.step,
          usage: usageFromEvent(d.usage),
          interrupted: d.interrupted === true ? true : undefined,
          dshSeq: ev.seq,
        },
      }
    }

    case 'tool/call': {
      const name = String(d.name ?? '')
      const callId = String(d.callId ?? '')
      if (callId) toolNames.set(callId, name)
      let args: unknown = {}
      try {
        args = JSON.parse(String(d.arguments ?? '{}'))
      } catch {
        args = { _raw: String(d.arguments ?? '') }
      }
      return { type: 'tool.call', payload: { name, args, step: d.step, callId, dshSeq: ev.seq } }
    }

    case 'tool/result': {
      const callId = String(d.message?.source?.callId ?? '')
      const text = textOf(d.message?.content?.[0]?.content)
      return {
        type: 'tool.result',
        payload: {
          name: toolNames.get(callId) ?? 'tool',
          ok: !d.error,
          summary: text.replace(/\s+/g, ' ').slice(0, 400),
          content: text.slice(0, 4000),
          step: d.step,
          callId,
          dshSeq: ev.seq,
        },
      }
    }

    case 'turn/end': {
      const reason = (d.reason ?? {}) as Record<string, any>
      if (reason.kind !== 'error') return null
      const err = reason.error ?? {}
      return {
        type: 'error',
        payload: { message: `${String(err.code ?? 'ERROR')}: ${String(err.message ?? '本轮执行失败')}` },
      }
    }

    default:
      return null
  }
}

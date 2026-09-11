import type { Dispatch } from 'react'
import type { AgentDataPort } from './ports'
import type { LibraryAction } from '@/modules/library'
import { applyStewardAction } from './apply'
import { loadTrust, mustConfirm, shouldAutoApply } from './trust'
import { buildContext, buildFieldCtx, type ContextExtra } from './context'
import { runTool, toolSpecs } from './tools'
import { getDriver } from './drivers'
import type { StewardAction, StewardSuggestion, ToolCall, ToolResult, TurnMessage } from './types'

/* ============================================================
   Agent 循环（书案侧）
   一轮用户消息 →
     模型（driver）→ 要求调用只读工具 → 书案本地执行 → 结果喂回 →
     直到模型给出最终回复与动作建议（或到达步数上限）
   全程产出事件：user.message / tool.call / tool.result / assistant.message / proposal.*
   ============================================================ */

export const MAX_STEPS = 6

export interface LoopEvent {
  type: 'tool.call' | 'tool.result' | 'assistant.message' | 'error' | 'proposal'
  payload: Record<string, unknown>
}

export interface RunAgentOptions {
  driverId: string
  prompt: string
  state: AgentDataPort
  dispatch: Dispatch<LibraryAction>
  contextExtra: ContextExtra
  emit: (event: LoopEvent) => void
  /** 执行动作（自动应用与否由 trust 档决定，默认逐条确认） */
  applyAction?: (action: StewardAction, auto: boolean) => void
  stepLimit?: number
}

export interface RunAgentResult {
  message: string
  suggestions: StewardSuggestion[]
  steps: number
  toolCalls: ToolResult[]
}

/**
 * 跑完一次用户消息的完整循环。
 * 动作的落库不在这里做：建议会以 LoopEvent('proposal') 抛给调用方，由 UI 按信任档处理。
 */
export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const { driverId, prompt, state, contextExtra, emit } = options
  const driver = getDriver(driverId)
  if (!driver) throw new Error(`未知驱动：${driverId}`)

  const trust = loadTrust()
  const specs = toolSpecs()
  const loop: TurnMessage[] = []
  const toolResults: ToolResult[] = []
  const suggestions: StewardSuggestion[] = []
  const limit = options.stepLimit ?? MAX_STEPS
  let message = ''
  let step = 0

  while (step < limit) {
    step += 1
    const ctx = buildContext(state, { ...contextExtra, transcript: loop })
    const askStartedAt = Date.now()
    const reply = await driver.ask(prompt, {
      ctx,
      tools: specs,
      transcript: loop,
      observations: toolResults.map((r) => ({
        name: r.name,
        args: '',
        ok: r.ok,
        content: r.content,
      })),
      step,
    })

    const askDuration = Date.now() - askStartedAt
    if (reply.message) {
      message = reply.message
      emit({
        type: 'assistant.message',
        payload: {
          text: reply.message,
          step,
          // 真实计时：DSH 的时间轴按 startedAt / durationMs 画 span
          startedAt: askStartedAt,
          durationMs: askDuration,
          modelMs: askDuration,
          // 真实 token 用量（桥从 DSH 会话日志读出）
          usage: reply.usage ?? null,
        },
      })
      loop.push({ role: 'assistant', text: reply.message })
    }

    for (const s of reply.suggestions ?? []) suggestions.push(s)

    const calls: ToolCall[] = reply.toolCalls ?? []
    if (calls.length === 0) break

    // 执行只读工具（书案本地）
    const env = {
      state,
      fieldCtx: buildFieldCtx(state),
      events: contextExtra.events,
      ui: buildContext(state, contextExtra).ui,
    }
    for (const call of calls) {
      const toolStartedAt = Date.now()
      emit({
        type: 'tool.call',
        payload: { name: call.name, args: call.args, id: call.id, step, startedAt: toolStartedAt },
      })
      const result = runTool(call, env)
      const toolDuration = Date.now() - toolStartedAt
      toolResults.push(result)
      emit({
        type: 'tool.result',
        payload: {
          name: call.name,
          ok: result.ok,
          id: call.id,
          step,
          startedAt: toolStartedAt,
          durationMs: toolDuration,
          summary: result.content.replace(/\s+/g, ' ').slice(0, 400),
          content: result.content.slice(0, 4000),
        },
      })
      loop.push({ role: 'tool', text: `${call.name} →\n${result.content}` })
    }
  }

  // 建议交给调用方按信任档落地
  for (const s of suggestions) {
    const action = s.payload
    const auto = shouldAutoApply(action, trust) && !mustConfirm(action)
    emit({
      type: 'proposal',
      payload: {
        suggestionId: s.id,
        kind: s.kind,
        title: s.title,
        description: s.description,
        action,
        auto,
        confirm: mustConfirm(action),
      },
    })
  }

  return { message, suggestions, steps: step, toolCalls: toolResults }
}

export { applyStewardAction, shouldAutoApply, mustConfirm, loadTrust }

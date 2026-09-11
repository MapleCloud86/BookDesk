/* ============================================================
   会话与事件（Agent 化改造 · 事实源在书案侧）
   append-only 事件流：对话、工具调用、建议、结果都记为事件，
   轨迹 / 回放 / 恢复 / 分叉都由它派生（与 DSH 会话日志同构）。
   ============================================================ */

/**
 * 会话是「工作台级」的：不绑定某一本书 / 主题 / 计划。
 * 需要某本书时由用户在输入框 @ 提及（显式意图），或由 Agent 用只读工具去查。
 */
export interface Session {
  id: string
  title: string
  createdAt: number
}

export type SessionEventType =
  | 'user.message'
  | 'assistant.message'
  | 'tool.call'
  | 'tool.result'
  | 'proposal.create'
  | 'proposal.resolve'
  /** 一批动作自动应用（可撤销） */
  | 'batch.applied'
  | 'batch.undone'
  | 'error'

export interface SessionEvent {
  id: string
  seq: number
  ts: number
  type: SessionEventType
  payload: Record<string, unknown>
}

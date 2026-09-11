/* ============================================================
   桥链路的共享小状态
   这些值必须活在「对话页之外」：桥的下行连接与工具处理器挂在 App 层
   （BridgeHost），页面切走时链路不能断，而对话页重新挂载后又要立刻拿到
   当前状态。因此不放 React 状态，放模块级 + 订阅。
   ============================================================ */

/* ---------------- 哪个会话正在跑 ---------------- */

/**
 * 记的是**会话 id** 而不是一个布尔：左侧历史列表要在那一行显示运行指示，
 * 而输入框只需要知道「当前有没有在跑」。
 */
let runningSessionId: string | null = null
const runningSubs = new Set<() => void>()

export function setRunningSession(sessionId: string | null): void {
  if (runningSessionId === sessionId) return
  runningSessionId = sessionId
  for (const notify of runningSubs) notify()
}

export function subscribeRunning(notify: () => void): () => void {
  runningSubs.add(notify)
  return () => runningSubs.delete(notify)
}

export function getRunningSessionId(): string | null {
  return runningSessionId
}

/** 有没有在跑（输入框的禁用与提示用这个快照，它是原始值，适合 useSyncExternalStore） */
export function isRunning(): boolean {
  return runningSessionId !== null
}

/* ---------------- 本地已发、待与 DSH 回显配对的用户消息 ---------------- */

/**
 * 发送时先本地 append（保留 mentions 这类 DSH 不知道的元数据），
 * DSH 会把同一条消息回显成 session.event —— 这里记一笔，收到回显时不再重复建行。
 */
let pendingUserEcho = 0

export function noteLocalUserMessage(): void {
  pendingUserEcho += 1
}

/** 收到一条 user/message 回显：有配对目标就吃掉，返回 true */
export function consumeUserEcho(): boolean {
  if (pendingUserEcho <= 0) return false
  pendingUserEcho -= 1
  return true
}

/* ---------------- 当前页签（给 ui.state 工具用） ---------------- */

let shellSection = 'chat'

export function setShellSection(next: string): void {
  shellSection = next
}

export function getShellSection(): string {
  return shellSection
}

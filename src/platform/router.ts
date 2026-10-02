/** 轻量哈希导航（工作台 / 架构页之间切换，不引入路由库） */
const PREV_KEY = 'shuan.prevHash'
type NavigationGate = (to: string) => boolean
const gates = new Set<NavigationGate>()

/** 宿主可以延迟用户发起的导航；平台不关心准备什么内容。 */
export function registerNavigationGate(gate: NavigationGate): () => void {
  gates.add(gate)
  return () => { gates.delete(gate) }
}

export function navigate(to: string): void {
  for (const gate of gates) if (gate(to)) return
  try {
    const from = window.location.hash
    if (from && !from.startsWith('#/read/')) sessionStorage.setItem(PREV_KEY, from)
  } catch {
    /* 忽略 */
  }
  window.location.hash = to
}

/** 进入阅读页之前的来源路由（用于「返回」的正确落点） */
export function previousHash(): string {
  try {
    return sessionStorage.getItem(PREV_KEY) ?? ''
  } catch {
    return ''
  }
}

/** 阅读页返回目标：从图书馆来就回图书馆，从对话来就回对话；默认图书馆 */
export function readerBackTarget(): { hash: string; label: string } {
  const prev = previousHash()
  if (prev.startsWith('#/library')) return { hash: '#/library', label: '返回图书馆' }
  if (prev.startsWith('#/notes')) return { hash: '#/notes', label: '返回笔记' }
  if (prev === '' || prev === '#/') return { hash: '#/library', label: '返回图书馆' }
  return { hash: '#/library', label: '返回图书馆' }
}

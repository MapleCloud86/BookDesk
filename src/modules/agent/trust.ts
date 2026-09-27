import { currentAccess, isWeb } from '@/platform/access'
/* ============================================================
   信任档：默认逐条确认（可切到自动应用），删除类始终确认
   持久化在 localStorage（浏览器本地偏好，不进备份）
   ============================================================ */

import type { ActionScope, StewardAction, TrustMode } from './types'
import { actionScope } from './types'

const KEY = 'shuan.trust'

export interface TrustConfig {
  mode: TrustMode
  /** 自动应用允许的范围（confirm 模式下忽略） */
  autoScopes: ActionScope[]
  /** 每轮最多自动应用的条数，防止模型一次改太多 */
  maxAutoPerTurn: number
}

const DEFAULT: TrustConfig = {
  // 默认逐条确认：只在用户点了「应用」之后才落地（用户可自行切到「自动应用」）
  mode: 'confirm',
  autoScopes: ['read', 'write'],
  maxAutoPerTurn: 8,
}

/** 会改变界面位置的动作：一律需要确认，绝不自动执行 */
const NAVIGATION_ACTIONS = new Set<string>(['library.query'])

export function loadTrust(): TrustConfig {
  try {
    const raw = localStorage.getItem(isWeb() ? `${KEY}:${currentAccess().role}` : KEY)
    if (!raw) return DEFAULT
    const parsed = JSON.parse(raw) as Partial<TrustConfig>
    return {
      mode: parsed.mode === 'confirm' ? 'confirm' : 'auto',
      autoScopes: Array.isArray(parsed.autoScopes)
        ? (parsed.autoScopes.filter((s) => s === 'read' || s === 'write' || s === 'destructive') as ActionScope[])
        : DEFAULT.autoScopes,
      maxAutoPerTurn:
        typeof parsed.maxAutoPerTurn === 'number' && parsed.maxAutoPerTurn > 0
          ? Math.min(32, Math.round(parsed.maxAutoPerTurn))
          : DEFAULT.maxAutoPerTurn,
    }
  } catch {
    return DEFAULT
  }
}

export function saveTrust(cfg: TrustConfig): void {
  try {
    localStorage.setItem(isWeb() ? `${KEY}:${currentAccess().role}` : KEY, JSON.stringify(cfg))
  } catch {
    /* 忽略 */
  }
}

/** 该动作是否可自动应用（不需要用户点确认） */
export function shouldAutoApply(action: StewardAction, cfg: TrustConfig): boolean {
  if (cfg.mode === 'confirm') return false
  return cfg.autoScopes.includes(actionScope(action))
}

/** 动作是否必须确认：删除类 + 导航类（即使用户开了自动应用也不自动跳转） */
export function mustConfirm(action: StewardAction): boolean {
  return actionScope(action) === 'destructive' || NAVIGATION_ACTIONS.has(action.kind)
}

export type { TrustMode }

import { toast } from 'sonner'
import type { Dispatch } from 'react'
import { ACTION_LABEL, actionScope, applyStewardAction, loadTrust, mustConfirm } from '@/modules/agent'
import type { StewardAction, StewardSuggestion } from '@/modules/agent'
import type { LibraryAction, LibraryState } from '@/modules/library'
import type { SessionApi } from './session/store'

/* ============================================================
   动作建议落地 / 撤销（从对话主区抽出来的）
   抽出来的理由：这条链路不只服务对话页 —— 桥的工具处理器现在挂在 App 层
   （BridgeHost），页面切走时它仍要能把 propose_actions 落成建议卡片。
   这里只依赖 getState/dispatch 与会话事件写入口，不依赖任何页面状态。
   ============================================================ */

/** 一批自动应用的动作（用于「撤销这一批」） */
export interface AutoItem {
  proposalId?: string
  kind?: string
  title: string
  summary: string
  inverse: StewardAction | null
}

export interface StewardPorts {
  lib: { getState: () => LibraryState; dispatch: Dispatch<LibraryAction> }
  session: Pick<SessionApi, 'append' | 'updateProposal'>
}

/** 撤销一批已应用的动作（删除类不可撤销） */
export function undoStewardBatch(ports: StewardPorts, items: { inverse: StewardAction | null }[]): void {
  let undone = 0
  for (const item of [...items].reverse()) {
    if (!item.inverse) continue
    const result = applyStewardAction(ports.lib.getState(), ports.lib.dispatch, item.inverse)
    if (result.changed) undone += 1
  }
  ports.session.append('batch.undone', { count: undone })
  if (undone > 0) toast.success(`已撤销 ${undone} 项`)
  else toast('这一批没有可撤销的动作（删除类不可撤销）')
}

/**
 * 建议 → 事件 + 按信任档落地。
 * 只读动作（执行筛选）不改数据，任何档位下都直接执行；
 * 写动作看信任档与单轮上限；删除类永远要用户确认。
 */
export function settleStewardSuggestions(ports: StewardPorts, suggestions: StewardSuggestion[]): void {
  const cfg = loadTrust()
  const autoItems: AutoItem[] = []
  let autoBudget = cfg.maxAutoPerTurn

  for (const suggestion of suggestions) {
    const action = suggestion.payload
    const destructive = mustConfirm(action)
    const scope = actionScope(action)
    const canAuto =
      scope === 'read' ||
      (!destructive && cfg.mode === 'auto' && cfg.autoScopes.includes('write') && autoBudget > 0)
    /**
     * `destructive` 不只含删除类 —— 导航类（library.query）也在其中（见 trust.ts 的
     * NAVIGATION_ACTIONS）。它的 scope 是 read，早先这里按 `scope === 'read' ? true`
     * 直接自动执行，于是「Agent 绝不触发导航」这条边界被绕过了：
     * applyStewardAction 里的 library.query 会真的 `navigate('#/library')`。
     * 因此 destructive 必须优先否决自动执行。
     */
    const auto = destructive ? false : canAuto
    if (scope !== 'read' && auto) autoBudget -= 1

    ports.session.append('proposal.create', {
      proposalId: suggestion.id,
      kind: suggestion.kind,
      title: suggestion.title,
      description: suggestion.description,
      action,
      status: 'pending',
      destructive,
    })
    if (!auto) continue

    const applied = applyStewardAction(ports.lib.getState(), ports.lib.dispatch, action)
    ports.session.updateProposal(suggestion.id, 'applied', applied.summary)
    if (applied.changed) {
      autoItems.push({
        proposalId: suggestion.id,
        kind: action.kind,
        title: ACTION_LABEL[action.kind] ?? action.kind,
        summary: applied.summary,
        inverse: applied.inverse,
      })
    }
  }

  if (autoItems.length > 0) {
    ports.session.append('batch.applied', { items: autoItems, count: autoItems.length })
    toast.success(`已自动应用 ${autoItems.length} 项`, {
      description: autoItems.map((item) => item.summary).join('；').slice(0, 120),
      action: { label: '撤销', onClick: () => undoStewardBatch(ports, autoItems) },
    })
  }
}

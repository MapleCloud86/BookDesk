import type { ComponentType } from 'react'
import { useWorkbench } from '@/modules/reading/state'
import { useSlotPanels } from '@/platform/slots'
import { IconClose, IconNotes, IconOutline, IconReference } from '@/platform/ui/icons'
import s from './Dock.module.css'

/* ============================================================
   插槽外壳：左栏（文档库）与右栏（面板 ribbon + 面板体）
   ============================================================ */

const PANEL_ICONS: Record<string, ComponentType<{ size?: number }>> = {
  outline: IconOutline,
  notes: IconNotes,
  reference: IconReference,
}

export function LeftDock() {
  const panels = useSlotPanels('left')
  return (
    <aside className={s.left}>
      {panels.map((p) => {
        const Comp = p.component
        return <Comp key={p.id} />
      })}
    </aside>
  )
}

export function RightDock() {
  const { state, dispatch } = useWorkbench()
  const panels = useSlotPanels('right')
  const active = panels.find((p) => p.id === state.activePanelId) ?? panels[0]

  return (
    <aside className={s.right}>
      <div className={s.rail} role="tablist" aria-orientation="vertical">
        {panels.map((p) => {
          const Icon = PANEL_ICONS[p.icon ?? ''] ?? IconOutline
          const isActive = active?.id === p.id
          return (
            <button
              key={p.id}
              className={`${s.railBtn} ${isActive ? s.railBtnActive : ''}`}
              role="tab"
              aria-selected={isActive}
              title={p.name}
              onClick={() => dispatch({ type: 'set-active-panel', id: p.id })}
            >
              <Icon size={17} />
            </button>
          )
        })}
        <span className={s.railSpacer} />
        <button
          className={s.railClose}
          title="收起右侧面板"
          onClick={() => dispatch({ type: 'toggle-right', open: false })}
        >
          <IconClose size={15} />
        </button>
      </div>

      <div className={s.body}>
        {active &&
          (() => {
            const Comp = active.component
            return <Comp />
          })()}
      </div>
    </aside>
  )
}

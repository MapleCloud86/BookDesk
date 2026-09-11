import { useMemo } from 'react'
import { getPanels } from './registry'
import type { PanelSlot } from './contracts'

/* ============================================================
   书案 · 插槽渲染
   面板通过注册表挂到 left / right 两个插槽（bottom 目前没有面板）。
   ============================================================ */

/** 返回某插槽下已注册的面板（用于 dock 的 tab 列表） */
export function useSlotPanels(slot: PanelSlot) {
  return useMemo(() => getPanels(slot), [slot])
}

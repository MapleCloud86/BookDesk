import { useCallback, useEffect, useState } from 'react'
import type { Theme } from '@/platform/contracts'

/* ============================================================
   主题（纸 / 墨）· 全局共享，读写 localStorage + <html>
   首页与阅读视图共用同一主题源。
   ============================================================ */

const KEY = 'shuan.theme'

export function getTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'ink' ? 'ink' : 'paper'
  } catch {
    return 'paper'
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}

export function setTheme(theme: Theme): void {
  // 交叉淡入：短暂开启颜色过渡（见 base.css :root[data-theme-anim]）
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    if (root.dataset.theme !== theme) {
      root.dataset.themeAnim = ''
      window.setTimeout(() => {
        delete root.dataset.themeAnim
      }, 300)
    }
  }
  applyTheme(theme)
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    /* ignore */
  }
}

export function useTheme(): [Theme, () => void] {
  const [theme, setT] = useState<Theme>(() => getTheme())

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const toggle = useCallback(() => {
    const next = getTheme() === 'paper' ? 'ink' : 'paper'
    setTheme(next)
    setT(next)
  }, [])

  return [theme, toggle]
}

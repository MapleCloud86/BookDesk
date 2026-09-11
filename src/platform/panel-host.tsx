import { createContext, useContext, type ReactNode } from 'react'
import type { WorkbenchDocument } from './content'

/* ============================================================
   书案 · 面板宿主契约（平台层）

   面板插件（目录 / 批注 / 引用，未来还有第三方）通过本契约拿到"当前文档"与
   "与正文的交互入口"，**不需要 import 阅读模块的内部 store**——
   这是插件可替换的前提，也避免了 notes ↔ reading 之间的双向依赖。

   由宿主（阅读模块的 ReadingView）提供实现。
   ============================================================ */

export interface PanelHost {
  /** 当前打开的文档（无文档时为 null） */
  document: WorkbenchDocument | null
  /** 当前高亮的批注 id（用于批注面板选中态） */
  activeAnnotationId: string | null
  /** 选中某条批注（只高亮，不滚动） */
  setActiveAnnotation(id: string | null): void
  /** 跳到某条批注：滚动到正文位置并闪烁（可重复触发） */
  jumpToAnnotation(id: string): void
}

const PanelHostContext = createContext<PanelHost | null>(null)

export function PanelHostProvider({ value, children }: { value: PanelHost; children: ReactNode }) {
  return <PanelHostContext.Provider value={value}>{children}</PanelHostContext.Provider>
}

/** 面板读取宿主上下文；不在阅读页时返回一个空实现，面板自行降级为空态 */
export function usePanelHost(): PanelHost {
  return (
    useContext(PanelHostContext) ?? {
      document: null,
      activeAnnotationId: null,
      setActiveAnnotation: () => {},
      jumpToAnnotation: () => {},
    }
  )
}

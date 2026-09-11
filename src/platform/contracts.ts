/* ============================================================
   书案 · 核心契约（平台层）
   所有扩展点在这里声明：阅读器 / 面板 / 命令 / Agent。
   第三方插件只需实现这些契约并调用注册 API 即可接入。
   ============================================================ */

import type { ComponentType } from 'react'
import type { WorkbenchDocument } from './content'

export interface ReaderContext {
  document: WorkbenchDocument
  /** 当前高亮中的批注 id */
  activeAnnotationId: string | null
  /** 在阅读区内选词 / 点击批注时回调 */
  onAnchor(anchor: { blockId: string; range?: { start: number; end: number } }): void
}

export interface ReaderRegistration {
  /** 匹配 ContentKind */
  kind: string
  name: string
  component: ComponentType<ReaderContext>
}

/* ---------------- 面板 ---------------- */

export type PanelSlot = 'left' | 'right' | 'bottom'

export interface PanelRegistration {
  id: string
  name: string
  /** 图标：内联 SVG path 的 d 值 */
  icon?: string
  slot: PanelSlot
  order?: number
  defaultOpen?: boolean
  component: ComponentType
}

/* ---------------- 命令 ---------------- */

export interface Command {
  id: string
  title: string
  group?: string
  keywords?: string[]
  run: () => void
}

/* ---------------- Agent（预留给 DeepSeek Harness） ---------------- */

export interface AgentSelection {
  text: string
  blockId?: string
}

export interface AgentHost {
  /** 当前打开文档 */
  getActiveDocument(): WorkbenchDocument | null
  /** 阅读区当前选中文本 */
  getSelection(): AgentSelection | null
  /**
   * 当前文档的全部批注
   * 注意：平台层不认识批注实体——将来由 notes 模块的 NotesPort 提供，
   * 这里不再声明；需要批注的 Agent 扩展应依赖 notes 端口。
   */
  /** 让工作台执行一个动作（打开文档、跳转批注等），返回是否被处理 */
  dispatch(action: AgentAction): boolean
}

export type AgentAction =
  | { type: 'open-document'; documentId: string }
  | { type: 'jump-annotation'; annotationId: string }
  | { type: 'highlight'; blockId: string; range: { start: number; end: number } }
  | { type: 'add-note'; note: string }

/**
 * Agent 扩展契约。
 *
 * 采用「命令式挂载」设计：`mount` 接收一个宿主 DOM 节点，
 * 返回可选的清理函数。这样既能挂载 React 组件，也能挂载
 * iframe（DeepSeek Harness 的 Web UI），或任何第三方运行时，
 * 而不强依赖单一前端框架。
 */
export interface AgentExtension {
  id: string
  name: string
  description?: string
  /** 是否内置（内置 Agent 作为占位，待接入 DSH 后替换） */
  builtin?: boolean
  mount(hostEl: HTMLElement, host: AgentHost): void | (() => void)
}

/* ---------------- 主题 ---------------- */

export type Theme = 'paper' | 'ink'

/* ---------------- 内容模型的再导出（保持旧引用路径可用） ---------------- */

export type {
  ContentKind,
  Cover,
  Block,
  OutlineItem,
  WorkbenchDocument,
} from './content'

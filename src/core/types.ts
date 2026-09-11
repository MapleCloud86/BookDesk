import type { ComponentType } from 'react'

/* ============================================================
   书案 · 核心类型契约
   所有扩展点都在这里声明。第三方插件（包括 DeepSeek Harness
   Agent）只需实现这些契约并调用注册 API 即可接入工作台。
   ============================================================ */

/** 内容种类。统一内容模型，阅读器可按 kind 插拔。 */
export type ContentKind = 'paper' | 'article' | 'book' | (string & {})

/** 文档元信息中可选的封面（用于书脊 / 列表缩略） */
export interface Cover {
  /** 封面主色（oklch / hex / css 颜色均可） */
  hue?: string
  /** 单字符或短词，如「论」「章」 */
  glyph?: string
  /** 可选背景渐变 */
  gradient?: string
}

/** 正文块：统一的内容模型，阅读器据此渲染 */
export type Block =
  | { id: string; type: 'heading'; level: 1 | 2 | 3; text: string }
  | { id: string; type: 'paragraph'; text: string }
  | { id: string; type: 'quote'; text: string; cite?: string }
  | { id: string; type: 'list'; ordered?: boolean; items: string[] }
  | { id: string; type: 'figure'; caption: string; hue?: string; glyph?: string; image?: string }

/** 大纲条目（由文档声明，供「大纲」面板导航） */
export interface OutlineItem {
  id: string
  level: number
  title: string
  blockId: string
}

/** 文档（统一内容模型） */
export interface WorkbenchDocument {
  id: string
  title: string
  subtitle?: string
  kind: ContentKind
  authors?: string[]
  source?: string
  tags: string[]
  createdAt: number
  /** 预计阅读时长（分钟） */
  readingTime: number
  /** 阅读进度 0..1 */
  progress: number
  cover?: Cover
  blocks: Block[]
  outline: OutlineItem[]
  /** 引用 / 参考文献 */
  references?: { id: string; label: string; text: string }[]
}

/* ---------------- 阅读器 ---------------- */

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
  /** 当前文档的全部批注 */
  getAnnotations(): Annotation[]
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

/* ---------------- 批注 ---------------- */

export type AnnotationColor = 'accent' | 'structural' | 'gold'

export interface Annotation {
  id: string
  documentId: string
  blockId: string
  range?: { start: number; end: number }
  quote: string
  note: string
  color: AnnotationColor
  createdAt: number
}

/* ---------------- 主题 ---------------- */

export type Theme = 'paper' | 'ink'

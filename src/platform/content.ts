/* ============================================================
   书案 · 内容模型（平台层共享的纯类型）
   阅读器、书库、导入器都消费同一份内容模型；这里不含任何业务逻辑，
   也不认识图书馆 / 笔记 / Agent 等上层模块。
   ============================================================ */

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
export interface BlockPresentation {
  role?: 'title' | 'subtitle' | 'epigraph' | 'caption'
  align?: 'center' | 'right'
}

export type Block = (
  | { id: string; type: 'heading'; level: 1 | 2 | 3; text: string }
  | { id: string; type: 'paragraph'; text: string }
  | { id: string; type: 'quote'; text: string; cite?: string }
  | { id: string; type: 'list'; ordered?: boolean; items: string[] }
  | { id: string; type: 'figure'; caption: string; hue?: string; glyph?: string; image?: string }

) & { presentation?: BlockPresentation; sourcePage?: number }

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

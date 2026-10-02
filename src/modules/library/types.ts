import type { Block, OutlineItem, WorkbenchDocument } from '@/platform/contracts'
import type { Annotation } from '@/modules/notes'
import type { FilterJoin, FilterRule, GroupField, SortRule } from './query'


/* ============================================================
   书案 · 书籍模型（首页书籍管理）
   ============================================================ */

export type BookFormat = 'epub' | 'pdf' | 'text'

export interface BookCover {
  /** 3D 书脊 / 卡片强调色（hex） */
  color: string
  /** 封面单字 */
  glyph: string
  /** 2D 卡片封面渐变（可选） */
  gradient?: string
  /** 真实封面图（data URL；EPUB 从 OPF 提取，PDF 默认取第一页） */
  image?: string
}

export interface Book {
  id: string
  title: string
  author: string
  format: BookFormat
  category: string
  tags: string[]
  cover: BookCover
  publisher?: string
  publishedYear?: number
  language?: string
  isbn?: string
  description?: string
  fileSize?: number
  addedAt: number
  lastOpenedAt?: number
  /** 阅读进度 0..1 */
  progress: number
  rating?: number
  /** 阅读内容（PDF 正文是可重新生成的衍生结果，原文件始终保留） */
  blocks?: Block[]
  pdfReading?: PdfReadingMetadata
  outline?: OutlineItem[]
  references?: WorkbenchDocument['references']
  /** 原始文件（导入的 epub/pdf；fileUrl 为会话级对象 URL，不持久化） */
  file?: { name: string; size: number; mime: string }
  fileUrl?: string
  /** 原文件 data URL，随快照持久化；不依赖会话级对象地址。 */
  fileData?: string
}

export interface PdfReadingMetadata {
  version: number
  sourceHash: string
  pageCount: number
  unsupportedPages: number[]
}

export interface PdfReadingResult {
  coverImage?: string
  blocks: Block[]
  outline: OutlineItem[]
  metadata: PdfReadingMetadata
}

export interface Category {
  id: string
  name: string
}

export type LibraryView = 'table' | 'list' | 'card' | 'shelf'

/* 查询模型：字段注册表见 fields.ts，查询实现见 query.ts */

export type { FieldKey, FieldKind, FilterOp, FieldContext, GroupEntry } from './fields'
export type { FilterRule, SortRule, GroupField, BookGroup, FilterJoin } from './query'
export { FIELDS, FIELD_LIST, GROUPABLE_FIELDS, fieldLabel, opsFor, opLabel, defaultOp } from './fields'
export { newRuleId, describeRule, describeSort, ruleReady } from './query'

/** 可持久化 / 备份的书库快照（不含 fileUrl 等会话态） */
export interface LibrarySnapshot {
  books: Book[]
  categories: Category[]
  /** 全局批注/笔记（跨书，Agent 与笔记页共用） */
  annotations: Annotation[]
  /** 查询条件（P1 通用化：多条件筛选 + 多关键字排序 + 单字段分组） */
  filters?: FilterRule[]
  filterJoin?: FilterJoin
  sort?: SortRule[]
  groupBy?: GroupField
  view: LibraryView
  /** 旧版单关键字排序字段（读旧备份时迁移） */
  sortKey?: string
  sortDir?: 'asc' | 'desc'
}

/**
 * 图书馆浏览偏好：筛选 / 分组 / 排序 / 视图 / 搜索词。
 * 刻意与书库大快照（书籍正文 + 封面 data URL）分开存一个小键：
 * 大快照写入可能因配额失败或变慢，偏好不该跟着一起丢——
 * 每次进图书馆都该是上次离开时的样子。
 */
export interface LibraryPrefs {
  version: 1
  filters: FilterRule[]
  filterJoin: FilterJoin
  sort: SortRule[]
  groupBy: GroupField
  view: LibraryView
  search: string
  updatedAt: number
}

/** 智能分类：一键筛选预设（通用化后就是几条筛选条件） */
export type SmartCategory = 'all' | 'recent' | 'unread' | 'reading' | 'finished'

export const SMART_CATEGORIES: { id: SmartCategory; name: string }[] = [
  { id: 'all', name: '全部书籍' },
  { id: 'recent', name: '最近阅读' },
  { id: 'unread', name: '未读' },
  { id: 'reading', name: '在读' },
  { id: 'finished', name: '读完' },
]

export const FORMAT_LABEL: Record<BookFormat, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  text: '文本',
}

export const FORMAT_ACCEPT = '.epub,.pdf'

/** 导入器的产出：一本书的元数据 + 可选阅读内容 */
export interface ImportedBook {
  title: string
  author?: string
  description?: string
  publisher?: string
  publishedYear?: number
  language?: string
  cover?: { color: string; glyph: string; image?: string }
  blocks?: Block[]
  outline?: OutlineItem[]
  file: { name: string; size: number; mime: string }
}

/** 导入器扩展契约：按格式注册，import(file) 产出书籍 */
export interface BookImporter {
  format: BookFormat
  name: string
  import(file: File): Promise<ImportedBook>
}

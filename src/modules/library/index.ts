/* ============================================================
   图书管理模块 · 公开端口（唯一合法入口）

   其他模块（agent / reading / chat / app）只允许从本文件 import，
   不允许深入模块内部文件。模块内的文件可自由重组，端口不变。

   目录职责：
     types.ts / fields.ts / query.ts     实体、字段注册表、查询引擎
     store.tsx / reducer.ts / selectors.ts  状态、动作、派生
     storage.ts                          持久化键位（library / library:prefs / library:shelf）
     HomePage / Toolbar / views / Inspector / ShelfView / ImportDialog  界面
     importers/                          导入器（EPUB / PDF）
     backup.ts / backupActions.ts        备份导出 / 恢复 / 合并
     seed/                               示例书目与正文
   ============================================================ */

/* ---------------- 状态与动作（agent 需要按动作类型落地） ---------------- */

export {
  LibraryProvider,
  // 细粒度订阅（新代码优先用这些）
  useLibrarySelector,
  useLibraryState,
  useLibraryStatus,
  useLibraryActions,
  useLibraryView,
  useVisibleBooks,
  useSelection,
  useSelectedBooks,
  useLibraryStats,
  useActiveQuery,
  useInspectBookIds,
  useBook,
  shallowEqual,
  // 迁移期兼容的全量订阅
  useLibrary,
} from './store'
export type { LibraryApi, LibraryActions, LibraryStore } from './store'
export type { LibraryState, LibraryAction } from './reducer'

/* ---------------- 实体与类型 ---------------- */

export { FORMAT_LABEL } from './types'
export type {
  Book,
  BookFormat,
  BookCover,
  Category,
  LibraryPrefs,
  LibrarySnapshot,
  LibraryView,
  PdfReadingResult,
} from './types'
export type { FieldContext, FieldKey, FieldKind, FilterOp, GroupEntry, RawValue } from './fields'
export type { FilterJoin, FilterRule, GroupField, SortRule, BookGroup } from './query'

/* ---------------- 查询引擎（纯函数，Agent 的 library.search 复用同一套） ---------------- */

export {
  buildGroups,
  describeRule,
  describeSort,
  filterBooks,
  searchBooks,
  sortBooksBy,
  newRuleId,
  ruleReady,
} from './query'
export { FIELDS, FIELD_LIST, FIELD_KEYS, GROUPABLE_FIELDS, fieldLabel, opsFor, opLabel, defaultOp, fieldOptions } from './fields'

/* ---------------- 界面（app 装配 / chat 的书籍属性栏） ---------------- */

export { HomePage } from './HomePage'
/** 阅读时长估算（阅读页头部用） */
export { estimateReadingTime } from './books'
export { Inspector } from './Inspector'

/* ---------------- 导入器（应用启动时注册） ---------------- */

export { bootImporters, getImporterFormats, readingBlocks } from './importers'
export { preparePdfReading } from './importers/pdfReading'

/** 备份导出 / 恢复 / 合并（设置页与图书馆「数据」菜单共用） */
export { exportLibrary, importLibraryFile } from './backupActions'

/* ---------------- 持久化（模块自有键位） ---------------- */

export {
  loadLibrarySnapshot,
  saveLibrarySnapshot,
  loadLibraryPrefs,
  saveLibraryPrefs,
  loadShelfCamera,
  saveShelfCamera,
  readLegacySnapshot,
  clearLegacySnapshot,
} from './storage'
export type { ShelfCamera } from './storage'

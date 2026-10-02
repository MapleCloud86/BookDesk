/* ============================================================
   阅读模块 · 公开端口

   其他模块只允许从本文件 import：
     app      —— 路由装配（#/read/:id）
     library  —— 阅读进度回写（经 library 端口反向调用，不 import 本模块内部）

   模块职责：阅读工作台状态、阅读器（按 kind 分发）、目录 / 引用 / 批注面板的宿主、
   阅读外壳（顶栏 / 双侧 dock / 状态栏）、以及这些扩展点的注册入口。

   依赖方向：reading → library（只读书籍与批注）、notes（批注面板）、platform。
   ============================================================ */

export { ReadingView, bookToDocument } from './ReadingView'
export { ReadingEntryProvider } from './ReadingEntry'

/** 阅读工作台状态（批注面板等需要知道"当前是哪篇文档"） */
export { WorkbenchProvider, useWorkbench } from './state'
export type { WorkbenchState, WorkbenchAction, WorkbenchApi } from './state'

/** 注册阅读器（paper / article / book / fallback） */
import { registerReaders } from './reader'
import { registerToc } from './toc/TocPanel'
import { registerReferences } from './references/ReferencesPanel'

/** 一次注册阅读模块贡献的全部扩展点（阅读器 + 目录 + 引用） */
export function registerReadingPlugins(): void {
  registerReaders()
  registerToc()
  registerReferences()
}

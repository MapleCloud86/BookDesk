/* ============================================================
   笔记模块 —— 【预留，尚未实现】

   本模块是「笔记 / 批注」这个业务实体的 owner 声明，目前只提供**类型与端口契约**，
   实现暂时仍由 library 代管（annotations 存在 LibraryState 里）。

   为什么先只留类型：`Annotation` 原本声明在平台层的 core/types.ts，
   属于「平台层持有业务实体」——把类型归位到本模块，既让平台层变干净，
   又不动任何实现，属于零风险的一步。

   ── 将来真正实现本模块时的搬运清单（TODO）──
   1. 状态：把 `annotations` 从 library/store.tsx 搬进本模块自己的 store
      （连同 add/remove/update-note 三个 reducer 分支与持久化调用）；
   2. 持久化：书库快照里的 annotations 键改由本模块写入（可拆成独立键，需迁移）；
   3. UI：plugins/notes/NotesPanel、plugins/reader 的划线渲染、
      shell/ConversationPane 的「全部批注」、pages 的笔记页占位 一起归位；
   4. 端口实现：把下面 NotesPort 的实现从 library 的临时委托改成本模块自有实现；
   5. Agent 集成：steward/tools.ts 的 notes.list / notes.search 改为读本模块端口，
      并让 AgentHost（platform/contracts.ts）通过本端口取批注——平台层不再声明批注实体；
   6. 边界：src/scripts/check-boundaries.mjs 里把 notes 的允许依赖从「无」放开到
      「library（迁移期）+ platform」，搬完后收回。

   约束：**不新增半成品 UI**（笔记页保持占位），避免重演"只有 Agent 能建、
   UI 只能看"的页面。
   ============================================================ */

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

/**
 * 笔记端口：其他模块只能通过它读写批注，不直接碰 notes 的内部状态。
 * 【预留态】实现暂由 library 代管（见 src/modules/library/index.ts 的说明）。
 */
export interface NotesPort {
  /** 某本书的全部批注（按时间升序） */
  byDocument(documentId: string): Annotation[]
  /** 关键词检索（原文 + 笔记） */
  search(q: string): Annotation[]
  /** 新增一条批注 */
  add(annotation: Annotation): void
  /** 修改某条批注的笔记内容 */
  updateNote(id: string, note: string): void
  /** 删除一条批注 */
  remove(id: string): void
}

/* ---------------- 批注端口实现（迁移期：委托给 library，耦合仅存在于本文件） ---------------- */

import { useLibrary } from '@/modules/library'

/**
 * 批注端口的临时实现：数据仍在 library 的 store 里。
 * 笔记模块落地时，把这里换成自有 store，其他模块无需改动。
 */
export function useNotes(): NotesPort {
  const lib = useLibrary()
  return {
    byDocument: (documentId) => lib.annotationsFor(documentId),
    search: (q) => {
      const needle = q.trim().toLowerCase()
      if (!needle) return []
      return lib.state.annotations.filter(
        (a) => a.quote.toLowerCase().includes(needle) || a.note.toLowerCase().includes(needle),
      )
    },
    add: (annotation) => lib.dispatch({ type: 'add-annotation', annotation }),
    updateNote: (id, note) => lib.dispatch({ type: 'update-annotation-note', id, note }),
    remove: (id) => lib.dispatch({ type: 'remove-annotation', id }),
  }
}

/* ---------------- 批注面板（实现暂存于本模块，实体与状态仍在 library 代管） ---------------- */

export { NotesPanel, registerNotes as registerNotesPanel } from './panel'

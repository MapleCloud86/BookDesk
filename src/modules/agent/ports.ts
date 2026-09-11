import type { Annotation } from '@/modules/notes'
import type {
  Book,
  Category,
  FilterJoin,
  FilterRule,
  GroupField,
  LibraryView,
  SortRule,
} from '@/modules/library'

/* ============================================================
   华安（Agent）模块 · 数据端口

   Agent 不认识图书馆的内部实现（React context / reducer / 存储），
   只依赖这里声明的**只读数据面**与**写动作通道**：

   - `AgentDataPort`：只读。LibraryState 结构上满足它，因此调用方无需改动，
     但 Agent 的编译期依赖被收窄到"它真正读的字段"——将来换数据来源
     （例如让 Agent 读远端书库）只需满足这个接口。
   - `AgentDispatch`：写。动作执行器 applyStewardAction 只依赖
     (state, dispatch, action) 三元组，不 import 任何 store。

   笔记模块落地后，批注会从 `AgentDataPort.annotations` 改为读取
   notes 模块的 NotesPort（见 src/modules/notes 的 TODO）。
   ============================================================ */

/** Agent 读取的书库数据面（LibraryState 是其超集） */
export interface AgentDataPort {
  books: Book[]
  categories: Category[]
  annotations: Annotation[]
  selectedIds: string[]
  search: string
  filters: FilterRule[]
  filterJoin: FilterJoin
  sort: SortRule[]
  groupBy: GroupField
  view: LibraryView
}

/** Agent 需要的界面状态（与 buildContext 的 ui 字段一致） */
export interface AgentUiState {
  section: string
  view: string
  selectedBookIds: string[]
  query: { search: string; filters: string[]; join: FilterJoin; sort: string[]; groupBy: GroupField }
}

/** 写动作通道：由宿主（图书模块的 reducer）提供 */
export type AgentDispatch = (action: unknown) => void

/**
 * 事件的结构化视图：Agent 只读 type/payload 两个字段，
 * 因此不需要 import 对话模块的 SessionEvent 类型——避免 agent ↔ chat 互相依赖成环。
 */
export interface AgentEvent {
  type: string
  payload: Record<string, unknown>
}

export interface AgentRuntimeEnv {
  data: AgentDataPort
  events: AgentEvent[]
  ui: AgentUiState
}

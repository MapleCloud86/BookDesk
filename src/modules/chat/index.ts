/* ============================================================
   对话模块 · 公开端口

   其他模块只允许从本文件 import。

   模块职责：会话与 append-only 事件流（session/）、对话主区（会话头部 + 三个视图 Tab）、
   轨迹时间轴、书籍实体芯片与 @ 提及解析、Markdown 渲染。
   依赖方向：chat → agent（执行一轮）、library（书籍数据与属性栏）、notes（批注端口）、platform。
   ============================================================ */

export { SessionProvider, useSession } from './session/store'
export type { Session, SessionEvent, SessionEventType } from './session/types'

/**
 * 桥链路宿主：连接 + 工具处理器 + 会话事件。
 * 必须挂在 App 层（路由之外）—— 它服务的是「一轮对话」，不是「对话页」，
 * 页面切走时链路不能断。
 */
export { BridgeHost } from './BridgeHost'
/** 把当前页签发布给桥链路（ui.state 工具要用） */
export { setShellSection } from './bridge-state'
/** 哪个会话正在跑：左侧历史列表据此显示运行指示（DSH 式脉冲点） */
export { getRunningSessionId, subscribeRunning } from './bridge-state'
/** 对话主区（左栏点「对话」/ 历史会话时渲染的主体） */
export { ConversationPane } from './ConversationPane'
/** 轨迹视图（对话 Tab 之一） */
export { Trajectory } from './Trajectory'
/** 书籍实体芯片与 @ 提及（供输入框与正文共用） */
export { BookRef } from './BookRef'
export { parseMentions, insertMention, resolveMentions, deleteTokenByKey } from './mentions'

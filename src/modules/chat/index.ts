/* ============================================================
   对话模块 · 公开端口

   其他模块只允许从本文件 import。

   模块职责：会话与 append-only 事件流（session/）、对话主区（会话头部 + 三个视图 Tab）、
   轨迹时间轴、书籍实体芯片与 @ 提及解析、Markdown 渲染。
   依赖方向：chat → agent（执行一轮）、library（书籍数据与属性栏）、notes（批注端口）、platform。
   ============================================================ */

export { SessionProvider, useSession } from './session/store'
export type { Session, SessionEvent, SessionEventType } from './session/types'

/** 对话主区（左栏点「对话」/ 历史会话时渲染的主体） */
export { ConversationPane } from './ConversationPane'
/** 轨迹视图（对话 Tab 之一） */
export { Trajectory } from './Trajectory'
/** 书籍实体芯片与 @ 提及（供输入框与正文共用） */
export { BookRef } from './BookRef'
export { parseMentions, insertMention, resolveMentions, deleteTokenByKey } from './mentions'

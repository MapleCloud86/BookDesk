/* ============================================================
   华安（Agent）模块 · 公开端口

   其他模块只允许从本文件 import：
     chat   —— 调 runAgent 执行一轮对话
     app    —— 设置页读写信任档、架构页展示工具与动作清单

   目录职责：
     loop.ts      多步循环（≤6 步）
     tools.ts     只读工具集（9 个，全部浏览器内执行）
     apply.ts     结构化动作执行器（含反向动作）
     trust.ts     信任档（默认逐条确认）
     context.ts   上下文拼装
     drivers.ts   驱动注册表（示例管家 / DeepSeek Harness）
     types.ts     工具 / 动作 / 建议的类型契约
     StewardSettings.tsx  华安设置界面（运行时目录、模型、Key）

   数据来源：本模块**只通过各业务模块的端口**读写数据（当前为 library 端口；
   笔记模块落地后走 notes 端口），不直接 import 模块内部文件。
   ============================================================ */

/** 内置技能（提示词模板，Skills 页展示并注入输入框） */
export { BUILTIN_SKILLS } from './skills'
export type { BuiltinSkill } from './skills'

export { runAgent } from './loop'
export type { RunAgentOptions, RunAgentResult, LoopEvent } from './loop'

export { TOOLS, runTool, toolSpecs } from './tools'
export type { ToolEnv } from './tools'

export { applyStewardAction } from './apply'
export { loadTrust, saveTrust, shouldAutoApply, mustConfirm } from './trust'
export type { TrustConfig, TrustMode } from './trust'
export { buildContext, buildFieldCtx, buildUiState, buildToolEnv } from './context'
export type { ContextExtra } from './context'
export { getDriver, listDrivers, checkDshHealth, bridgeUrl, sendPrompt, fetchUsage, REQUIRED_BRIDGE_API } from './drivers'
export type { RemoteReply, BridgeHealth, SessionUsage } from './drivers'
export { StewardSettingsDialog, StewardSettingsForm, TrustSettings } from './StewardSettings'

export { ACTION_SCOPE, ACTION_LABEL, actionScope } from './types'
export type {
  StewardAction,
  StewardSuggestion,
  ActionScope,
  ToolCall,
  ToolResult,
  ToolSpec,
  StewardContext,
  BookMeta,
  NoteMeta,
  TokenUsage,
} from './types'

import type {
  AgentExtension,
  Command,
  PanelRegistration,
  ReaderRegistration,
} from './contracts'

/* ============================================================
   书案 · 扩展注册表
   一个模块级单例。插件在加载时调用 register* 即可接入，
   与 DeepSeek Harness「一切皆插件」的注册思想一致。
   ============================================================ */

interface Registry {
  readers: Map<string, ReaderRegistration>
  panels: PanelRegistration[]
  commands: Command[]
  agents: AgentExtension[]
}

const registry: Registry = {
  readers: new Map(),
  panels: [],
  commands: [],
  agents: [],
}

/** 注册一个阅读器（对应一种内容 kind） */
export function registerReader(reg: ReaderRegistration): void {
  if (registry.readers.has(reg.kind)) {
    console.warn(`[shuan] 阅读器 kind="${reg.kind}" 已被覆盖`)
  }
  registry.readers.set(reg.kind, reg)
}

/** 注册一个面板（挂到 left / right / bottom 插槽）。同 id 重复注册时覆盖，保证幂等。 */
export function registerPanel(reg: PanelRegistration): void {
  const i = registry.panels.findIndex((p) => p.id === reg.id)
  if (i >= 0) registry.panels[i] = reg
  else registry.panels.push(reg)
}

/** 注册一个命令（进入命令面板）。同 id 重复注册时覆盖。 */
export function registerCommand(cmd: Command): void {
  const i = registry.commands.findIndex((c) => c.id === cmd.id)
  if (i >= 0) registry.commands[i] = cmd
  else registry.commands.push(cmd)
}

/** 注册一个 Agent 扩展（DeepSeek Harness 由此接入）。同 id 重复注册时覆盖。 */
export function registerAgent(agent: AgentExtension): void {
  const i = registry.agents.findIndex((a) => a.id === agent.id)
  if (i >= 0) registry.agents[i] = agent
  else registry.agents.push(agent)
}

export function getReader(kind: string): ReaderRegistration | undefined {
  return registry.readers.get(kind) ?? registry.readers.get('fallback')
}

export function getPanels(slot: PanelRegistration['slot']): PanelRegistration[] {
  return registry.panels
    .filter((p) => p.slot === slot)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

export function getAllPanels(): PanelRegistration[] {
  return [...registry.panels]
}

export function getCommands(): Command[] {
  return [...registry.commands]
}

export function getAgents(): AgentExtension[] {
  return [...registry.agents]
}

export function getReaderKinds(): string[] {
  return [...registry.readers.keys()]
}

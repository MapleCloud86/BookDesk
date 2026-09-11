import { useMemo, useState, type ComponentType } from 'react'
import { getAllPanels, getAgents, getCommands, getReaderKinds } from '@/platform/registry'
import { TOOLS } from '@/modules/agent'
import { ACTION_SCOPE } from '@/modules/agent'
import {
  IconAgent,
  IconArrowLeft,
  IconArticle,
  IconBook,
  IconBraces,
  IconCommand,
  IconGrid,
  IconImport,
  IconLayers,
  IconNotes,
  IconOutline,
  IconPanelRight,
  IconReference,
  IconStore,
} from '@/platform/ui/icons'
import {
  ARCH_MODULES,
  MODULE_RULES,
  appNodes,
  convNodes,
  dataNodes,
  extensionNodes,
  flows,
  kernelNodes,
  pluginNodes,
  runtimeNodes,
  stackNodes,
  type ArchNode,
} from './data'
import s from './ArchitecturePage.module.css'

/* ============================================================
   系统架构页（独立页面，经 #/architecture 访问）
   把内核 / 扩展点 / 内置插件 / 数据流画成可交互的架构图。
   ============================================================ */

const ICONS: Record<string, ComponentType<{ size?: number }>> = {
  reader: IconArticle,
  book: IconBook,
  outline: IconOutline,
  notes: IconNotes,
  reference: IconReference,
  agent: IconAgent,
  panel: IconPanelRight,
  command: IconCommand,
  types: IconBraces,
  registry: IconLayers,
  store: IconStore,
  slots: IconGrid,
  layers: IconLayers,
  import: IconImport,
}

const ALL_NODES = [
  ...appNodes,
  ...convNodes,
  ...pluginNodes,
  ...extensionNodes,
  ...runtimeNodes,
  ...kernelNodes,
  ...dataNodes,
  ...stackNodes,
]

const KIND_BADGE: Record<ArchNode['kind'], string> = {
  app: '应用',
  conv: '对话',
  runtime: '华安运行时',
  plugin: '插件',
  extension: '扩展点',
  kernel: '内核',
  agent: 'Agent',
  data: '数据',
  stack: '组件',
}

type TabId = 'modules' | 'layers' | 'stack' | 'flow'

const TABS: { id: TabId; label: string; count?: number }[] = [
  { id: 'modules', label: '业务模块', count: ARCH_MODULES.length },
  { id: 'layers', label: '架构分层' },
  { id: 'stack', label: '技术栈', count: stackNodes.length },
  { id: 'flow', label: '数据流', count: flows.length },
]

function NodeCard({
  node,
  selected,
  onSelect,
}: {
  node: ArchNode
  selected: boolean
  onSelect: () => void
}) {
  const Icon = ICONS[node.icon] ?? IconBook
  return (
    <button
      className={`${s.node} ${selected ? s.nodeSelected : ''}`}
      data-kind={node.kind}
      onClick={onSelect}
    >
      <span className={s.nodeIcon}>
        <Icon size={17} />
      </span>
      <span className={s.nodeText}>
        <span className={s.nodeName}>{node.name}</span>
        <span className={s.nodeEn}>{node.en}</span>
      </span>
      {node.tags?.includes('DSH') && <span className={s.dshTag}>DSH</span>}
    </button>
  )
}

function Layer({
  title,
  en,
  nodes,
  selectedId,
  onSelect,
}: {
  title: string
  en: string
  nodes: ArchNode[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  return (
    <section className={s.layer}>
      <div className={s.layerHead}>
        <span className={s.layerTitle}>{title}</span>
        <span className={s.layerEn}>{en}</span>
        <span className={s.layerCount}>{nodes.length}</span>
      </div>
      <div className={s.layerGrid}>
        {nodes.map((n) => (
          <NodeCard
            key={n.id}
            node={n}
            selected={n.id === selectedId}
            onSelect={() => onSelect(n.id)}
          />
        ))}
      </div>
    </section>
  )
}

function Connector({ label }: { label: string }) {
  return (
    <div className={s.connector}>
      <div className={s.connectorLine} />
      <span className={s.connectorLabel}>{label}</span>
      <div className={s.connectorArrow} />
    </div>
  )
}

function FlowRow({ flow }: { flow: (typeof flows)[number] }) {
  return (
    <div className={s.flow}>
      <div className={s.flowHead}>
        <span className={s.flowTitle}>{flow.title}</span>
        <span className={s.flowEn}>{flow.en}</span>
      </div>
      <div className={s.flowSteps}>
        {flow.steps.map((st, i) => (
          <span key={i} className={s.flowStepWrap}>
            <span className={`${s.flowStep} ${st.accent ? s.flowStepAccent : ''}`}>
              <span className={s.flowLabel}>{st.label}</span>
              {st.en && <span className={s.flowStepEn}>{st.en}</span>}
            </span>
            {i < flow.steps.length - 1 && <span className={s.flowArrow}>→</span>}
          </span>
        ))}
      </div>
      <p className={s.flowNote}>{flow.note}</p>
    </div>
  )
}

function Inspector({ node }: { node: ArchNode | null }) {
  if (!node) {
    return (
      <div className={s.inspectorEmpty}>
        <span className={s.inspectorEmptyIcon}>
          <IconLayers size={20} />
        </span>
        <p>点击任意节点，查看它的文件路径、契约与职责。</p>
      </div>
    )
  }
  const Icon = ICONS[node.icon] ?? IconBook
  return (
    <div className={s.inspectorBody}>
      <div className={s.inspectorTop}>
        <span className={s.inspectorIcon} data-kind={node.kind}>
          <Icon size={20} />
        </span>
        <div>
          <div className={s.inspectorName}>{node.name}</div>
          <div className={s.inspectorEn}>{node.en}</div>
        </div>
        <span className={s.inspectorBadge} data-kind={node.kind}>
          {KIND_BADGE[node.kind]}
        </span>
      </div>

      <div className={s.inspectorSection}>
        <div className={s.inspectorLabel}>路径</div>
        <code className={s.inspectorPath}>{node.path}</code>
      </div>

      {node.version && (
        <div className={s.inspectorSection}>
          <div className={s.inspectorLabel}>版本</div>
          <code className={s.inspectorPath}>{node.version}</code>
        </div>
      )}

      <div className={s.inspectorSection}>
        <div className={s.inspectorLabel}>职责</div>
        <p className={s.inspectorDetail}>{node.detail}</p>
      </div>

      {node.contract && (
        <div className={s.inspectorSection}>
          <div className={s.inspectorLabel}>契约</div>
          <code className={s.inspectorContract}>{node.contract}</code>
        </div>
      )}

      {node.tags && node.tags.length > 0 && (
        <div className={s.inspectorTags}>
          {node.tags.map((t) => (
            <span key={t} className={s.inspectorTag}>
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export function ArchitecturePage() {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = useMemo(
    () => ALL_NODES.find((n) => n.id === selectedId) ?? null,
    [selectedId],
  )
  const [tab, setTab] = useState<TabId>('modules')

  const stackGroups = useMemo(() => {
    const groups: { name: string; items: ArchNode[] }[] = []
    for (const n of stackNodes) {
      const name = n.group ?? '其他'
      const g = groups.find((x) => x.name === name)
      if (g) g.items.push(n)
      else groups.push({ name, items: [n] })
    }
    return groups
  }, [])

  const readers = getReaderKinds().length
  const panels = getAllPanels().length
  const agents = getAgents().length
  const commands = getCommands().length
  const toolCount = TOOLS.length
  const actionCount = Object.keys(ACTION_SCOPE).length
  const destructiveCount = Object.values(ACTION_SCOPE).filter((s) => s === 'destructive').length

  return (
    <div className={s.page}>
      <header className={s.topbar}>
        <button className={s.backBtn} onClick={() => (window.location.hash = '')}>
          <IconArrowLeft size={16} />
          返回工作台
        </button>
        <span className={s.topbarBrand}>
          书案 <span className={s.topbarMuted}>· 系统架构</span>
        </span>
        <span className={s.topbarHash}>#/architecture</span>
      </header>

      <div className={s.scroll}>
        <div className={s.container}>
          <section className={s.hero}>
            <div className={s.eyebrow}>System Architecture</div>
            <h1 className={s.title}>
              系统架构<span className={s.dot}>。</span>
            </h1>
            <p className={s.sub}>一切皆面板 · 内核极小 · 能力外置 · 边界由契约定义</p>

            <div className={s.stats}>
              <span className={s.stat}>
                <b>{readers}</b> 阅读器
              </span>
              <span className={s.stat}>
                <b>{panels}</b> 面板
              </span>
              <span className={s.stat}>
                <b>{agents}</b> Agent
              </span>
              <span className={s.stat}>
                <b>{commands}</b> 命令
              </span>
              <span className={s.stat}>
                <b>{toolCount}</b> 只读工具
              </span>
              <span className={s.stat}>
                <b>{actionCount}</b> 动作
                <span className={s.statNote}>（{destructiveCount} 个需确认）</span>
              </span>
              <span className={s.statMuted}>阅读器 / 面板 / Agent / 命令实时读取注册表 registry.ts；工具与动作读取源码常量</span>
            </div>
          </section>

          <div className={s.layout}>
            <main className={s.diagram}>
              <div className={s.tabs} role="tablist" aria-label="架构视图">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={tab === t.id}
                    className={`${s.tab} ${tab === t.id ? s.tabActive : ''}`}
                    onClick={() => setTab(t.id)}
                  >
                    {t.label}
                    {t.count !== undefined && <span className={s.tabCount}>{t.count}</span>}
                  </button>
                ))}
              </div>

              {tab === 'layers' && (
                <div key="layers" role="tabpanel" className={`${s.panel} anim-view`}>
                  <div className={s.legend}>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="app" />应用层
                    </span>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="plugin" />插件层
                    </span>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="extension" />扩展点
                    </span>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="agent" />Agent · DSH
                    </span>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="conv" />对话与轨迹
                    </span>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="runtime" />华安运行时
                    </span>
                    <span className={s.legendItem}>
                      <i className={s.legendDot} data-kind="kernel" />内核
                    </span>
                  </div>

                  <Layer
                    title="应用层"
                    en="Application"
                    nodes={appNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                  <Connector label="主功能区 · #/ 对话 · #/library 图书馆 · #/notes 笔记 · #/plugins 插件 · #/skills 技能 · #/settings 设置 · #/read/:id 阅读 · #/architecture 架构" />
                  <Layer
                    title="对话与轨迹层"
                    en="Conversation & Trajectory"
                    nodes={convNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                  <Connector label="append-only 事件流 → IndexedDB（sessions · session:&lt;id&gt;:events）" />
                  <Layer
                    title="插件层"
                    en="Plugins"
                    nodes={pluginNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                  <Connector label="registerReader · registerPanel · registerCommand · registerAgent · registerImporter" />
                  <Layer
                    title="扩展点层"
                    en="Extension Points"
                    nodes={extensionNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                  <Connector label="registry.ts 幂等注册 · 规划中的 Tool / Skill 注册表" />
                  <Layer
                    title="华安运行时层"
                    en="Agent Runtime"
                    nodes={runtimeNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                  <Connector label="POST /api/prompt（仅用户消息）→ 常驻会话（dsh --profile sdk）→ 工具经 MCP 原生调用 · 事件沿 SSE 回流（session.event）· 用量按 sessionId 从投影缓存读" />
                  <Layer
                    title="内核层"
                    en="Kernel"
                    nodes={kernelNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                  <Connector label="快照 / 事件流 → IndexedDB · 备份 JSON · localStorage 偏好" />
                  <Layer
                    title="数据层"
                    en="Data & Persistence"
                    nodes={dataNodes}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                </div>
              )}

              {tab === 'modules' && (
                <div key="modules" role="tabpanel" className={`${s.panel} anim-view`}>
                  <p className={s.panelHint}>
                    模块化的主维度是**业务实体**，不是技术分层：每个模块拥有自己的实体与状态，对外只暴露一个端口
                    （index.ts），跨模块必须走端口。下面 {MODULE_RULES.length} 条规则由 <code>scripts/check-boundaries.mjs</code> 在
                    <code>npm run build</code> 里强制校验——违规即构建失败，地图不会偷偷过期。
                  </p>
                  <div className={s.moduleRules}>
                    {MODULE_RULES.map((r) => (
                      <div key={r.id} className={s.moduleRule}>
                        <code className={s.moduleRuleId}>{r.id}</code>
                        <span>{r.text}</span>
                      </div>
                    ))}
                  </div>
                  <div className={s.moduleGrid}>
                    {ARCH_MODULES.map((m) => (
                      <div key={m.id} className={`${s.moduleCard} ${m.status === 'reserved' ? s.moduleCardReserved : ''}`}>
                        <div className={s.moduleHead}>
                          <span className={s.moduleName}>{m.name}</span>
                          {m.status === 'reserved' && <span className={s.moduleBadge}>预留</span>}
                        </div>
                        <code className={s.modulePath}>{m.en}</code>
                        <div className={s.moduleRow}>
                          <span className={s.moduleLabel}>拥有</span>
                          <span>{m.owner}</span>
                        </div>
                        <div className={s.moduleRow}>
                          <span className={s.moduleLabel}>端口</span>
                          <code className={s.moduleCode}>{m.port}</code>
                        </div>
                        <div className={s.moduleRow}>
                          <span className={s.moduleLabel}>允许依赖</span>
                          <span>{m.allowed.join(' · ')}</span>
                        </div>
                        <div className={s.moduleRow}>
                          <span className={s.moduleLabel}>实际依赖</span>
                          <span>{m.deps.join(' · ')}</span>
                        </div>
                        <p className={s.moduleDetail}>{m.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'stack' && (
                <div key="stack" role="tabpanel" className={`${s.panel} anim-view`}>
                  <p className={s.panelHint}>
                    按分组列出本项目实际依赖与自研组件（含设计令牌层、自研 Markdown、轨迹时间轴与用量采集链路），点击任一卡片查看版本、路径与职责。版本号取自 package.json 的声明范围（^x.y.z），实际安装版本以 lock 文件为准——不手写，就不会过期。
                  </p>
                  {stackGroups.map((g) => (
                    <Layer
                      key={g.name}
                      title={g.name}
                      en={`${g.items.length} 项`}
                      nodes={g.items}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                    />
                  ))}
                </div>
              )}

              {tab === 'flow' && (
                <div key="flow" role="tabpanel" className={`${s.panel} anim-view`}>
                  <p className={s.panelHint}>
                    五条主链路：对话执行流（工具循环 + 信任档 + 撤销）、用量与计时流、阅读流、书库查询流、持久化与备份流。
                  </p>
                  {flows.map((f) => (
                    <FlowRow key={f.id} flow={f} />
                  ))}
                </div>
              )}
            </main>

            <aside className={s.inspector}>
              <Inspector node={selected} />
            </aside>
          </div>
        </div>
      </div>
    </div>
  )
}

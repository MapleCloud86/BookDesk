import pkg from '../../../package.json'

/* ============================================================
   书案 · 系统架构数据模型
   与 src/core · src/shell · src/session · src/modules/agent 的真实结构一一对应，
   用于「系统架构」页的可视化展示。
   ============================================================ */

export type ArchNodeKind =
  | 'app'
  | 'conv'
  | 'plugin'
  | 'extension'
  | 'runtime'
  | 'agent'
  | 'kernel'
  | 'data'
  | 'stack'

export interface ArchNode {
  id: string
  name: string
  en: string
  kind: ArchNodeKind
  icon: string
  /** 文件路径（mono 展示） */
  path: string
  /** 一句话职责 */
  detail: string
  /** 契约 / 签名（可选，mono 代码块展示） */
  contract?: string
  /** 亮点标签 */
  tags?: string[]
  /** 技术栈分组（仅 kind='stack' 使用） */
  group?: string
  /** 版本号（仅 kind='stack' 使用） */
  version?: string
}

/* ---------------- 应用层：左栏列表 + 右主区单页 ---------------- */

export const appNodes: ArchNode[] = [
  {
    id: 'app-shell',
    name: 'Agent 壳层',
    en: 'AgentShell',
    kind: 'app',
    icon: 'agent',
    path: 'src/app/AgentShell.tsx',
    detail:
      '整体布局：左栏是唯一的导航（主功能区：新建对话 / 图书馆 / 笔记 / 插件 / Skills，其下是历史对话列表，底部是连接状态与设置），右主区是一页内容。窄屏（<820px）左栏收成抽屉。',
    contract: '#/',
  },
  {
    id: 'app-library',
    name: '图书馆',
    en: 'HomePage',
    kind: 'app',
    icon: 'book',
    path: 'src/modules/library/HomePage.tsx',
    detail:
      '书籍管理主体页面：页头（藏书统计 / 数据备份 / 纸墨主题）→ 工具栏（搜索、筛选、排序、分组、四种视图）→ 列表，选中书籍时右侧出现属性栏。左栏分类已移除，筛选能力收进工具栏。',
    contract: '#/library',
  },
  {
    id: 'app-notes',
    name: '笔记',
    en: 'NotesPage',
    kind: 'app',
    icon: 'notes',
    path: 'src/app/pages/pages.tsx',
    detail: '批注记录入口（当前为占位）：显示批注总数与覆盖书数、使用提示与最近一条；批注本身已随正文高亮写入书库。',
    contract: '#/notes',
  },
  {
    id: 'app-plugins',
    name: '插件',
    en: 'PluginsPage',
    kind: 'app',
    icon: 'panel',
    path: 'src/app/pages/pages.tsx',
    detail:
      '插件扩展系统：已注册的阅读器 / 面板 / Agent / 导入器 / 命令清单，Agent 只读工具清单与 12 种动作（按风险分级：9 写 / 2 删 / 1 只读界面），以及插件目录加载的规划项。',
    contract: '#/plugins',
  },
  {
    id: 'app-skills',
    name: 'Skills',
    en: 'SkillsPage',
    kind: 'app',
    icon: 'command',
    path: 'src/modules/agent/skills.ts',
    detail: '内置技能列表：每条技能是一段预置指令，点「在对话里使用」注入当前会话输入框；后续版本由插件目录提供。',
    contract: '#/skills',
  },
  {
    id: 'app-settings',
    name: '设置',
    en: 'SettingsPage',
    kind: 'app',
    icon: 'registry',
    path: 'src/app/pages/pages.tsx',
    detail:
      '华安能力与权限（信任档、自动应用范围、单轮上限、工具清单）· Agent 运行时（独立 DSH 目录 / 模型 / 独立 API Key）· 数据备份 · 外观 · 开发者入口。',
    contract: '#/settings',
  },
  {
    id: 'app-reader-host',
    name: '阅读宿主',
    en: 'ReaderHost · TopBar · Dock',
    kind: 'app',
    icon: 'reader',
    path: 'src/modules/reading/ReaderHost.tsx',
    detail:
      '阅读整页的外壳与分发：ReaderHost 按文档 kind 取注册表里的阅读器并挂载；TopBar（目录开关 / 文档标题 / 搜索命令 / 主题 / 双侧面板 / 架构入口）、LeftDock 与 RightDock 按插槽渲染目录 / 批注 / 引用面板，StatusBar 显示字数与进度。',
    contract: 'getReader(kind) · useSlotPanels(slot)',
    tags: ['kind 分发', '插槽渲染'],
  },
  {
    id: 'app-read',
    name: '阅读页',
    en: 'ReadingView',
    kind: 'app',
    icon: 'reader',
    path: 'src/modules/reading/ReadingView.tsx',
    detail:
      '独立整页：文本 / EPUB 走阅读工作台（阅读器 + 目录 / 批注 / 引用），PDF 走内嵌查看器。这里只做阅读，不挂 Agent、也不把会话绑到书上；返回只有目录面板标题左侧那一个，按来路落点。',
    contract: '#/read/:id',
  },
  {
    id: 'app-arch',
    name: '架构页',
    en: 'ArchitecturePage',
    kind: 'app',
    icon: 'layers',
    path: 'src/app/architecture',
    detail: '本页：把应用 / 对话 / 插件 / 扩展点 / 华安运行时 / 内核 / 数据七层画成可交互的架构图，并列出技术栈与数据流。',
    contract: '#/architecture',
  },
]

/* ---------------- 对话与轨迹层 ---------------- */

export const convNodes: ArchNode[] = [
  {
    id: 'conv-pane',
    name: '对话主区',
    en: 'ConversationPane',
    kind: 'conv',
    icon: 'agent',
    path: 'src/modules/chat/ConversationPane.tsx',
    detail:
      '会话头部（可编辑标题 / 信任档 / 驱动芯片 / 操作）+ 视图 Tab（对话 / 上下文 / 轨迹）。对话 Tab 渲染事件流：用户气泡、助手 Markdown + 底部信息条（复制 / 用量 / 用时 / 时间）、轻量工具行、建议与自动应用卡片、撤销。',
    contract: '<ConversationPane />',
    tags: ['事件流', 'DSH 对话规格'],
  },
  {
    id: 'conv-bookref',
    name: '书籍实体（@ 提及）',
    en: 'BookRef · mentions',
    kind: 'conv',
    icon: 'book',
    path: 'src/modules/chat/BookRef.tsx · src/modules/chat/mentions.ts',
    detail:
      '对话里的书籍实体：正文内联芯片与输入框镜像层芯片同一套外观（无底色、加粗 + 结构蓝，书名完整不省略）。输入框保留真实 textarea，文字透明、下层镜像层按 canvas 实测 token 宽度钉住芯片宽度，因此换行与光标始终对齐；`@《书名》` 作为整体删除，退格命中即整块消失。点击芯片不跳页，而是在最右侧打开书籍属性栏。',
    contract: 'parseMentions / insertMention / resolveMentions / deleteTokenByKey',
    tags: ['@ 引用', '镜像层对齐'],
  },
  {
    id: 'conv-palette',
    name: '命令面板',
    en: 'CommandPalette',
    kind: 'conv',
    icon: 'search',
    path: 'src/modules/reading/CommandPalette.tsx',
    detail:
      '⌘K 唤起的命令面板（cmdk）：内置视图命令（切主题 / 专注阅读 / 折叠目录与右栏 / 回到书库 / 查看架构）叠加注册表里的插件命令。当前只在阅读页挂载，主界面尚未提供入口。',
    contract: 'registerCommand({ id, title, group, run })',
    tags: ['cmdk', '⌘K'],
  },
  {
    id: 'conv-dim',
    name: '会话宽度把手',
    en: 'WidthHandle',
    kind: 'conv',
    icon: 'panel',
    path: 'src/platform/prefs.ts',
    detail:
      '与 DSH 相同、默认存在：正文列两侧各一条 40px 把手，悬停出现 3px 圆角长条（两端 52px 渐隐、骑在指针 Y 上）；拖拽按 outwardWidth 计算（列宽变化 2×），落盘 localStorage，可一键回到自适应。',
    contract: 'resolveChatWidth(column, pref) · localStorage[shuan.chatWidth]',
  },
  {
    id: 'conv-md',
    name: 'Markdown 渲染',
    en: 'Markdown',
    kind: 'conv',
    icon: 'notes',
    path: 'src/modules/chat/Markdown.tsx',
    detail:
      '零依赖 Markdown：标题 / 段落 / 列表 / 引用 / 分割线 / 行内 code / 粗斜体 / 链接 / 围栏代码块（语言标签 + 复制）/ GFM 表格 / 任务列表。排版对齐 DSH 正文（14/24 基准、标题 21/19/18、代码块 11/19）。',
    contract: '<Markdown text={...} />',
  },
  {
    id: 'conv-traj',
    name: '轨迹视图',
    en: 'Trajectory',
    kind: 'conv',
    icon: 'outline',
    path: 'src/modules/chat/Trajectory.tsx',
    detail:
      '回合感知的事件台账 + 可交互时间概览，投影模型与 DSH 一致：sequence（默认等宽序号）/ duration / actual / time 四种模式，三条泳道「输入 / 模型 / 工具」，视口层承载缩放平移，助手记录按 TTFT → 解码双色渐变。右侧检查器显示字段、内容、结果与 Payload。',
    contract: '<Trajectory events={session.events} />',
    tags: ['DSH Trajectory'],
  },
  {
    id: 'conv-session',
    name: '会话事件流',
    en: 'SessionProvider',
    kind: 'conv',
    icon: 'store',
    path: 'src/modules/chat/session/store.tsx',
    detail:
      '会话事实源在书案侧：append-only 事件流写 IndexedDB（sessions + session:<id>:events）。事件类型：user.message / assistant.message / tool.call / tool.result / proposal.create / proposal.resolve / batch.applied / batch.undone / error。会话按需创建：startDraft 只进草稿态，第一条 append 才落库成会话（启动时清理历史遗留空会话）。DSH 只作执行引擎。',
    contract: 'startDraft / append / updateProposal / clearEvents',
    tags: ['append-only', '事实源'],
  },
  {
    id: 'conv-surface',
    name: 'DSH 表面令牌',
    en: '.dsh-surface',
    kind: 'conv',
    icon: 'layers',
    path: 'src/styles/dsh-surface.css',
    detail:
      '对话区与轨迹区共用的一层令牌：命名与结构照 DSH（label / layer / border / hover / brand / cat），取值全部指向书案的纸·墨·朱批·金·结构蓝，切换主题自动跟随。结构效果（0.5px 细线、行交互、类别色、渐变）照 DSH。',
    contract: '--cv-label-1 … --cv-cat-error · 类别芯片 .dsh-cat',
  },
]

/* ---------------- 插件层 ---------------- */

export const pluginNodes: ArchNode[] = [
  {
    id: 'reader',
    name: '阅读器',
    en: 'reader',
    kind: 'plugin',
    icon: 'reader',
    path: 'src/modules/reading/reader',
    detail: '按内容 kind 插拔正文渲染器。当前注册 paper / article / book 三种，外加 fallback 兜底；划词高亮、批注定位都在这里发生。',
    contract: 'registerReader({ kind, name, component })',
    tags: ['论文', '文章', '书章', 'fallback'],
  },
  {
    id: 'toc',
    name: '目录',
    en: 'toc',
    kind: 'plugin',
    icon: 'outline',
    path: 'src/modules/reading/toc',
    detail: '挂在阅读页 left 插槽（阅读页唯一的返回入口就在它的标题左侧）。列出当前书籍的章节大纲，点击跳转正文；与已移除的「大纲」面板读同一份 outline，因此只保留这一个。',
    contract: 'registerPanel({ id: "toc", slot: "left" })',
  },
  {
    id: 'notes',
    name: '批注',
    en: 'notes',
    kind: 'plugin',
    icon: 'notes',
    path: 'src/modules/notes',
    detail: '挂在 right 插槽。管理当前文档的批注——与 Agent 只读工具（notes.list / notes.search）共用书库里的同一份批注数据，支持编辑、定位（点击回跳正文块）与删除。（`#/notes` 笔记页目前仍是入口占位。）',
    contract: 'registerPanel({ slot: "right" })',
  },
  {
    id: 'references',
    name: '引用',
    en: 'references',
    kind: 'plugin',
    icon: 'reference',
    path: 'src/modules/reading/references',
    detail: '挂在 right 插槽。展示文档的参考文献列表。',
    contract: 'registerPanel({ slot: "right" })',
  },
]

/* ---------------- 扩展点层 ---------------- */

export const extensionNodes: ArchNode[] = [
  {
    id: 'ext-reader',
    name: 'Reader 扩展点',
    en: 'ReaderRegistration',
    kind: 'extension',
    icon: 'reader',
    path: 'src/platform/contracts.ts',
    detail: '声明正文渲染器契约：接收 ReaderContext（当前文档、高亮批注、锚点回调），按 kind 动态挂载。',
    contract: 'registerReader(reg)',
  },
  {
    id: 'ext-panel',
    name: 'Panel 扩展点',
    en: 'PanelRegistration',
    kind: 'extension',
    icon: 'panel',
    path: 'src/platform/contracts.ts',
    detail: '声明面板契约：挂到 left / right / bottom 三个插槽之一，可设默认展开与排序。',
    contract: 'registerPanel(reg)',
  },
  {
    id: 'ext-command',
    name: 'Command 扩展点',
    en: 'Command',
    kind: 'extension',
    icon: 'command',
    path: 'src/platform/contracts.ts',
    detail: '声明命令契约：进入命令面板（⌘K），内置动作与插件命令统一检索执行。',
    contract: 'registerCommand(cmd)',
  },
  {
    id: 'ext-agent',
    name: 'Agent 扩展点',
    en: 'AgentExtension',
    kind: 'agent',
    icon: 'agent',
    path: 'src/platform/contracts.ts',
    detail: '命令式挂载契约：mount(hostEl, host) 返回清理函数，可挂 React、iframe 或第三方运行时；通过 AgentHost 读写工作台上下文。',
    contract: 'registerAgent(agent)',
    tags: ['DSH'],
  },
  {
    id: 'ext-importer',
    name: 'Importer 扩展点',
    en: 'ImporterRegistration',
    kind: 'extension',
    icon: 'import',
    path: 'src/modules/library/importers',
    detail: '按格式注册导入器：EPUB 解包抽取元数据、封面与正文插图并解析章节；PDF 记录元数据并生成会话级对象 URL。',
    contract: 'registerImporter({ format, import(file) })',
    tags: ['epub', 'pdf'],
  },
  {
    id: 'ext-tool',
    name: 'Tool 扩展点（规划）',
    en: 'ToolSpec',
    kind: 'extension',
    icon: 'registry',
    path: 'src/modules/agent/tools.ts',
    detail:
      '只读工具目前以数组形式内置在书案侧；下一步抽成 ToolRegistry，插件可按作用域（read / write）注册自己的工具，并由同一套权限档与轨迹记录托管。',
    contract: 'TOOLS: ToolSpec[] → registerTool(spec)',
    tags: ['规划', 'P4'],
  },
  {
    id: 'ext-skill',
    name: 'Skill 扩展点（规划）',
    en: 'SkillExtension',
    kind: 'extension',
    icon: 'command',
    path: 'src/modules/agent/skills.ts',
    detail: '技能当前是内置常量（4 条指令）；规划为由插件目录提供的注册表，支持参数化调用与结果回灌对话。',
    contract: 'BUILTIN_SKILLS → registerSkill(skill)',
    tags: ['规划', 'P4'],
  },
]

/* ---------------- 华安运行时层 ---------------- */

export const runtimeNodes: ArchNode[] = [
  {
    id: 'rt-loop',
    name: 'Agent 循环',
    en: 'runAgent',
    kind: 'runtime',
    icon: 'agent',
    path: 'src/modules/agent/loop.ts',
    detail:
      '书案侧的多步循环：拼装上下文 → driver.ask → 若模型要求调用只读工具则本地执行并把结果回灌 → 直到给出最终回复与结构化动作（上限 6 步）。每一步都产出 tool.call / tool.result / assistant.message 事件，并记录真实 startedAt 与 durationMs。',
    contract: 'runAgent({ driverId, prompt, state, contextExtra, emit })',
    tags: ['最多 6 步', '真实计时'],
  },
  {
    id: 'rt-tools',
    name: '只读工具集',
    en: 'TOOLS',
    kind: 'runtime',
    icon: 'registry',
    path: 'src/modules/agent/tools.ts',
    detail:
      '9 个工具，全部在浏览器内执行、不写数据、不出网：library.search（复用图书馆同一套查询模型）、library.stats、book.get / book.outline / book.content（正文分页 + grep）、notes.list / notes.search、session.recent、ui.state。',
    contract: 'runTool(call, env) → ToolResult',
    tags: ['只读', '本地执行'],
  },
  {
    id: 'rt-actions',
    name: '动作执行器',
    en: 'applyStewardAction',
    kind: 'runtime',
    icon: 'command',
    path: 'src/modules/agent/apply.ts',
    detail:
      '把 12 种结构化动作落到书库 store，并按 read / write / destructive 分级；执行前过滤不存在的 id，同时算出反向动作供一键撤销（标签增删、进度回填、批注增删、逐本分类回填…）。',
    contract: 'applyStewardAction(state, dispatch, action) → { summary, inverse, changed }',
    tags: ['12 种动作', '可撤销'],
  },
  {
    id: 'rt-trust',
    name: '信任档',
    en: 'trust.ts',
    kind: 'runtime',
    icon: 'registry',
    path: 'src/modules/agent/trust.ts',
    detail:
      '默认「自动应用」：只读与写动作直接生效并给出一键撤销；删除类（delete-theme / delete-plan / delete-note / delete-books）始终需要确认。可在设置页切成「逐条确认」、勾选自动应用范围、限制单轮上限。',
    contract: 'loadTrust() · shouldAutoApply(action) · mustConfirm(action)',
    tags: ['权限档', 'localStorage'],
  },
  {
    id: 'rt-context',
    name: '上下文拼装',
    en: 'buildContext',
    kind: 'runtime',
    icon: 'types',
    path: 'src/modules/agent/context.ts',
    detail:
      '每轮交给模型的快照：全字段元数据 + 批注全文 + 统计分布 + 当前界面状态（页签 / 视图 / 选中书 / 生效查询）+ 本会话近期轨迹。正文不进 prompt，需要时用 book.content 按需读。',
    contract: 'buildContext(state, { section, view, events }) → StewardContext',
  },
  {
    id: 'rt-usage',
    name: '用量采集',
    en: 'readUsage',
    kind: 'runtime',
    icon: 'store',
    path: 'server/dsh-bridge.mjs',
    detail:
      'DSH headless 不把 usage 打到 stdout，但会写进独立 DSH 目录的会话日志（record.rows.tokenUsage）。桥在每次 /ask 后读取该文件，回传真实用量与 contextBreakdown；书案把它写进 assistant.message 事件，用于助手底部信息条与轨迹检查器。',
    contract: 'tokenUsage.totals{uncachedInputTokens,outputTokens,cacheReadTokens}',
    tags: ['真实用量'],
  },
  {
    id: 'rt-drivers',
    name: '驱动注册表',
    en: 'drivers.ts',
    kind: 'runtime',
    icon: 'slots',
    path: 'src/modules/agent/drivers.ts',
    detail:
      '两个驱动同契约：示例管家（规则引擎，离线可用，同样支持工具循环与用量估算）与 DeepSeek Harness（经本地桥）。桥就绪时自动切换，也可手动点芯片。',
    contract: 'AgentDriver.ask(prompt, { ctx, tools, observations, step })',
    tags: ['mock', 'dsh'],
  },
  {
    id: 'rt-bridge',
    name: '本地桥',
    en: 'dsh-bridge.mjs',
    kind: 'runtime',
    icon: 'command',
    path: 'server/dsh-bridge.mjs',
    detail:
      '浏览器不能拉进程，故由 Node 桥代劳：维护独立 DSH_HOME 与独立 API Key，接收 prompt + 上下文 + 工具清单 + 已观测结果 + 转录，spawn dsh headless，回收 JSON（message / toolCalls / suggestions）与用量。',
    contract: 'GET /health · GET|POST /config · POST /ask',
    tags: ['127.0.0.1:8790'],
  },
  {
    id: 'rt-dsh',
    name: 'DeepSeek Harness',
    en: 'dsh --profile headless',
    kind: 'agent',
    icon: 'agent',
    path: 'agent/dsh-home',
    detail:
      '华安背后的模型运行时：以独立 DSH_HOME 运行（默认 agent/dsh-home），模型、推理档与独立 API Key 由书案配置，与全局 ~/.dsh 解耦；会话日志同时是真实用量的来源。',
    contract: 'DSH_HOME + DEEPSEEK_API_KEY 注入子进程',
    tags: ['0.1.2-rc.1', '独立运行时'],
  },
]

/* ---------------- 内核层 ---------------- */

export const kernelNodes: ArchNode[] = [
  {
    id: 'types',
    name: '类型契约',
    en: 'types.ts',
    kind: 'kernel',
    icon: 'types',
    path: 'src/platform/contracts.ts',
    detail: '声明全部契约与统一内容模型：Document / Block / Reader / Panel / Command / Agent / Annotation / Theme。',
  },
  {
    id: 'registry',
    name: '注册表',
    en: 'registry.ts',
    kind: 'kernel',
    icon: 'registry',
    path: 'src/platform/registry.ts',
    detail: '模块级单例注册表，幂等注册（同 id / kind 覆盖）。内核不承载具体能力，只维护注册关系。',
    contract: 'registerReader / registerPanel / registerCommand / registerAgent',
  },
  {
    id: 'store',
    name: '运行时状态',
    en: 'store.tsx',
    kind: 'kernel',
    icon: 'store',
    path: 'src/modules/reading/state.tsx',
    detail: 'useReducer 维护文档、批注、纸墨主题与面板开关；对外暴露 useWorkbench()。',
    contract: 'useWorkbench() → { state, dispatch, activeDocument, agentHost }',
  },
  {
    id: 'slots',
    name: '插槽渲染',
    en: 'slots.tsx',
    kind: 'kernel',
    icon: 'slots',
    path: 'src/platform/slots.tsx',
    detail: '把「已注册的面板」渲染成 React 树，供阅读页左右栏使用。',
    contract: 'useSlotPanels(slot) / PanelMount({ id })',
  },
  {
    id: 'fields',
    name: '字段注册表',
    en: 'fields.ts',
    kind: 'kernel',
    icon: 'registry',
    path: 'src/modules/library/fields.ts',
    detail:
      '书库查询的单一事实：17 个字段（书名 / 作者 / 出版社 / 分类 / 格式 / 标签 / 阅读进度 / 评分 / 出版年 / 语言 / ISBN / 文件大小 / 入库时间 / 最近阅读 / 批注数 / 正文字数 / 有正文）的取值、格式化、可选值、分组规则与适用运算符。筛选 / 排序 / 分组控件与 Agent 的 library.search 工具都读它，新增字段只需加一条。',
    contract: 'FIELDS · opsFor(field) · defaultOp(field)',
    tags: ['17 字段'],
  },
  {
    id: 'query',
    name: '查询引擎',
    en: 'query.ts',
    kind: 'kernel',
    icon: 'slots',
    path: 'src/modules/library/query.ts',
    detail:
      '与具体字段解耦的查询实现：多条件筛选（AND / OR，未填完的条件忽略）、多关键字排序（空值恒在最后、枚举按展示名）、单字段分组（多值字段可入多组、日期按月、进度分桶）与人话描述。',
    contract: 'filterBooks / sortBooksBy / buildGroups / describeRule',
  },
]

/* ---------------- 数据层（持久化） ---------------- */

export const dataNodes: ArchNode[] = [
  {
    id: 'shuan-store',
    name: '书库状态',
    en: 'library · store.tsx',
    kind: 'data',
    icon: 'store',
    path: 'src/modules/library/store.tsx',
    detail:
      '书库 reducer + 派生选择器（筛选 / 排序 / 分组 / 统计）。启动异步水合 IndexedDB 快照，变更防抖落库；浏览偏好（filters / filterJoin / sort / groupBy / view / search）单独存 library:prefs 小键并在启动时覆盖快照，即使大快照写失败也不会「每次进来都刷新」；旧版单关键字排序与 smartCategory 自动迁移。',
    contract: 'hydrate / merge-snapshot / set-filters / set-sort / set-group',
  },
  {
    id: 'shuan-db',
    name: 'IndexedDB',
    en: 'lib · db.ts',
    kind: 'data',
    icon: 'layers',
    path: 'src/platform/storage/kv.ts',
    detail:
      '库 shuan-db（kv 存储），键位：library（书库快照：书籍 / 分类 / 批注 / 查询条件）、library:prefs（浏览偏好：筛选 / 分组 / 排序 / 视图 / 搜索词）、library:shelf（3D 书架视角）、sessions（会话列表）、session:<id>:events（每个会话的 append-only 事件流）。容量数百 MB，容纳正文与封面 data URL。',
    contract: 'loadLibrarySnapshot / saveLibrarySnapshot / loadKey / saveKey',
    tags: ['shuan-db', 'kv'],
  },
  {
    id: 'shuan-prefs',
    name: '本地偏好',
    en: 'localStorage',
    kind: 'data',
    icon: 'registry',
    path: 'src/platform/theme.tsx · src/modules/agent/trust.ts',
    detail:
      '轻量偏好：主题（纸 / 墨）、信任档、本地桥地址覆盖。阅读与对话的宽度偏好（shuan.reader / shuan.chatWidth）由对话与轨迹层的「宽度把手」节点负责，此处不重复。书库与会话主体都在 IndexedDB。',
    contract: 'shuan.theme / shuan.trust / shuan.dshUrl',
  },
  {
    id: 'shuan-backup',
    name: '备份文件',
    en: 'library · backup.ts',
    kind: 'data',
    icon: 'import',
    path: 'src/modules/library/backup.ts',
    detail:
      '书库导出为 JSON（剥离会话态 fileUrl），支持从备份恢复（替换）与合并导入（按 id 补新）；解析时校验字段与运算符白名单，旧版快照自动迁移到新查询模型。',
    contract: 'buildBackup() / parseBackup()',
    tags: ['导出', '恢复', '合并'],
  },
]

/* ---------------- 技术栈与三方组件 ---------------- */

function stack(
  id: string,
  group: string,
  name: string,
  en: string,
  icon: string,
  version: string,
  detail: string,
  extra: Partial<ArchNode> = {},
): ArchNode {
  return { id, group, name, en, icon, kind: 'stack', version, path: extra.path ?? `npm: ${en}`, detail, ...extra }
}

/* 依赖版本一律从 package.json 读取：本页曾因手写版本漂过 3 个（TypeScript / Vite / plugin-react）。
   展示的是声明范围（^x.y.z），实际安装版本以 lock 文件为准。 */
const DEP_VERSIONS: Record<string, string> = {
  ...pkg.dependencies,
  ...pkg.devDependencies,
}
const dep = (name: string): string => DEP_VERSIONS[name] ?? '—'


/* ---------------- 业务模块（垂直切片 · 模块化的主维度） ---------------- */

export interface ArchModule {
  id: string
  name: string
  en: string
  /** 该模块拥有的业务实体 */
  owner: string
  /** 对外端口（唯一合法入口） */
  port: string
  /** 允许依赖的模块 */
  allowed: string[]
  /** 当前实际依赖（由 scripts/check-boundaries.mjs 校验） */
  deps: string[]
  detail: string
  status?: 'reserved'
}

export const MODULE_RULES: { id: string; text: string }[] = [
  { id: 'R1', text: '平台层不认识业务：src/platform/** 不得 import 任何业务模块' },
  { id: 'R2', text: '跨模块只能走对方端口：只允许 import @/modules/<name>（不许深入内部文件）' },
  { id: 'R3', text: '依赖白名单：只有登记的边才允许（见下表）' },
  { id: 'R4', text: 'app 是装配层：只有 main.tsx 与 app 内部可以依赖 app' },
  { id: 'R5', text: '模块之间不得成环（迁移期豁免会在构建日志里显式打印）' },
  { id: 'R6', text: '能力元数据单一事实源：桥的 KIND 白名单必须与 ACTION_SCOPE 完全一致' },
]

export const ARCH_MODULES: ArchModule[] = [
  {
    id: 'library',
    name: '图书管理',
    en: 'modules/library',
    owner: 'Book · Category · 字段注册表 · 查询引擎',
    port: 'modules/library/index.ts',
    allowed: ['notes', 'platform'],
    deps: ['notes（仅类型：Annotation）', 'platform'],
    detail:
      '书库实体、字段注册表与查询引擎、四种视图与属性栏、导入器、备份、示例种子。状态三分：reducer（纯函数）/ selectors（纯函数，可单测）/ storage（键位）。',
  },
  {
    id: 'notes',
    name: '笔记（预留）',
    en: 'modules/notes',
    owner: 'Annotation（批注实体）',
    port: 'modules/notes/index.ts',
    allowed: ['library', 'reading', 'platform'],
    deps: ['library（迁移期：端口实现委托给书库）'],
    detail:
      '只做了「预留」：实体类型与 NotesPort 契约在此，实现暂由 library 代管；批注面板已归位到本模块，并通过宿主契约与正文交互。落地清单见模块文件头 TODO。',
    status: 'reserved',
  },
  {
    id: 'reading',
    name: '阅读',
    en: 'modules/reading',
    owner: '阅读工作台状态 · 阅读器注册 · 目录 / 引用面板',
    port: 'modules/reading/index.ts',
    allowed: ['library', 'notes', 'platform'],
    deps: ['library（书籍与进度）', 'notes（批注类型）', 'platform'],
    detail:
      '阅读整页的外壳（顶栏 / 双侧 dock / 状态栏）、按 kind 分发的阅读器、阅读页命令面板；对外只暴露 ReadingView 与 registerReadingPlugins()。',
  },
  {
    id: 'chat',
    name: '对话',
    en: 'modules/chat',
    owner: 'Session · 事件流（append-only）',
    port: 'modules/chat/index.ts',
    allowed: ['agent', 'library', 'notes', 'platform'],
    deps: ['agent（执行一轮）', 'library（书籍数据与属性栏）', 'platform'],
    detail:
      '会话与事件流、对话主区（会话头部 + 对话 / 上下文 / 轨迹三个 Tab）、轨迹时间轴、书籍实体芯片与 @ 提及、Markdown 渲染。',
  },
  {
    id: 'agent',
    name: '华安（Agent）',
    en: 'modules/agent',
    owner: '工具集 · 动作集 · 信任档 · 驱动',
    port: 'modules/agent/index.ts',
    allowed: ['library', 'notes', 'platform'],
    deps: ['library（经 AgentDataPort 只读面）', 'notes（经 NotesPort）', 'platform'],
    detail:
      '多步循环（≤6 步）、9 个只读工具、12 个结构化动作与反向动作、信任档、上下文拼装、驱动注册表、内置技能提示词。数据面已收窄为 AgentDataPort，不再依赖书库 store 的类型。',
  },
]

export const stackNodes: ArchNode[] = [
  // 核心框架
  stack('react', '核心框架', 'React', 'react', 'types', dep('react'),
    '界面运行时：函数组件 + Hooks。壳层、对话、轨迹、书库与架构页都由它组织。',
    { contract: 'useReducer + Context 管理书库、阅读运行时与会话事件流' }),
  stack('react-dom', '核心框架', 'React DOM', 'react-dom', 'types', dep('react-dom'),
    '渲染宿主：createRoot 挂载（src/main.tsx）与 sonner Toaster 的 portal。',
    { contract: 'createRoot(document.getElementById("root"))' }),
  stack('types', '核心框架', '类型定义', '@types/react · @types/react-dom · @types/three', 'registry',
    `${dep('@types/react')} / ${dep('@types/react-dom')} / ${dep('@types/three')}`,
    'React 与 three.js 的类型声明（devDependency）：strict 模式下的类型来源，不进运行时包。',
    { path: 'devDependencies', contract: 'tsconfig: strict + noUnusedLocals + noUnusedParameters' }),
  stack('typescript', '核心框架', 'TypeScript', 'typescript', 'registry', dep('typescript'),
    '全量类型契约（strict）：扩展点、书籍模型、查询模型、Agent 工具 / 动作 / 信任档都由类型约束，tsc --noEmit 进构建门槛。',
    { contract: 'npm run build = tsc --noEmit && vite build' }),
  stack('vite', '核心框架', 'Vite', 'vite', 'layers', dep('vite'),
    '开发服务器与生产构建；three.js 拆为独立懒加载 chunk，主包保持轻量。',
    { path: 'vite.config.ts', contract: 'plugins: react() + tailwindcss()' }),
  stack('vite-plugin-react', '核心框架', '@vitejs/plugin-react', '@vitejs/plugin-react', 'layers', dep('@vitejs/plugin-react'),
    'React 的 Fast Refresh 与 JSX 转换。'),

  // UI 与样式
  stack('tailwind', 'UI 与样式', 'Tailwind CSS', 'tailwindcss', 'layers', dep('tailwindcss'),
    '原子化样式。通过 @theme inline 把 shadcn 语义令牌映射到书案的纸 / 墨 / 朱批令牌，随主题联动。',
    { path: 'src/styles/shadcn.css', contract: '@theme inline { --color-primary: var(--sh-primary) }' }),
  stack('tailwind-vite', 'UI 与样式', '@tailwindcss/vite', '@tailwindcss/vite', 'layers', dep('@tailwindcss/vite'),
    'Vite 版 Tailwind v4 插件，免 PostCSS 配置。'),
  stack('tokens', 'UI 与样式', '设计令牌层', 'tokens.css · dsh-surface.css', 'slots', '本项目',
    '两层令牌：纸 / 墨 / 朱批 / 金 / 结构蓝（全局），以及 Agent 表面层 .dsh-surface —— 命名与结构照 DSH（label / layer / border / hover / brand / cat），取值指向书案令牌，因此对话与轨迹是「DSH 的形 + 书案的色」。',
    { path: 'src/styles/', contract: 'light-dark() 驱动纸 / 墨主题' }),
  stack('shadcn', 'UI 与样式', 'shadcn/ui', 'shadcn (copy-in)', 'panel', '—',
    '复制式组件（无运行时依赖）：Button / Dialog / Select / Popover / Command / Sonner / Badge / Input / Checkbox / DropdownMenu / Tooltip，代码在仓库内可改。',
    { path: 'src/platform/ui/', tags: ['复制式', '可改'], contract: 'npx shadcn@latest add <component>' }),
  stack('cva', 'UI 与样式', 'class-variance-authority', 'class-variance-authority', 'registry', dep('class-variance-authority'),
    '组件变体（variant/size）声明，shadcn 组件样式分支基于它。'),
  stack('cn', 'UI 与样式', 'clsx + tailwind-merge', 'clsx · tailwind-merge', 'registry', `${dep('clsx')} / ${dep('tailwind-merge')}`,
    'cn() 类名合并：clsx 处理条件类名，tailwind-merge 解决类冲突。', { path: 'src/platform/utils.ts' }),
  stack('animate', 'UI 与样式', 'tw-animate-css', 'tw-animate-css', 'slots', dep('tw-animate-css'),
    '进场/退场动画工具类（data-[state=open] 系列），Dialog / Select / Popover 的动效来源；另有自研的页面 / 视图 / 侧栏过渡与 prefers-reduced-motion 兜底。'),
  stack('lucide', 'UI 与样式', 'lucide-react', 'lucide-react', 'outline', dep('lucide-react'),
    '图标集：壳层左栏、工具行、轨迹工具栏与各面板按钮的矢量图标。'),

  // 交互原语
  stack('radix-dialog', '交互原语', 'Radix Dialog', '@radix-ui/react-dialog', 'panel', dep('@radix-ui/react-dialog'),
    '模态对话框原语：导入书籍、华安设置共用；无样式、自带焦点与键盘无障碍。'),
  stack('radix-select', '交互原语', 'Radix Select', '@radix-ui/react-select', 'panel', dep('@radix-ui/react-select'),
    '下拉选择：筛选字段 / 运算符、分组、排序、分类选择等。'),
  stack('radix-dropdown', '交互原语', 'Radix DropdownMenu', '@radix-ui/react-dropdown-menu', 'panel', dep('@radix-ui/react-dropdown-menu'),
    '行操作菜单（阅读 / 详情 / 删除）与「数据」备份菜单。'),
  stack('radix-popover', '交互原语', 'Radix Popover', '@radix-ui/react-popover', 'panel', dep('@radix-ui/react-popover'),
    '浮层容器：工具栏「筛选」规则面板与「排序」多关键字面板。'),
  stack('radix-checkbox', '交互原语', 'Radix Checkbox', '@radix-ui/react-checkbox', 'panel', dep('@radix-ui/react-checkbox'),
    '多选框：表格 / 列表 / 卡片的多选。'),
  stack('radix-tooltip', '交互原语', 'Radix Tooltip', '@radix-ui/react-tooltip', 'panel', dep('@radix-ui/react-tooltip'),
    '悬停提示：更多操作等图标按钮的可读性补充。'),
  stack('radix-slot', '交互原语', 'Radix Slot', '@radix-ui/react-slot', 'panel', dep('@radix-ui/react-slot'),
    'asChild 能力：把按钮样式套到自定义触发器上（Popover / Select 触发器等）。'),
  stack('cmdk', '交互原语', 'cmdk', 'cmdk', 'command', dep('cmdk'),
    '命令面板内核：⌘K 的检索、分组、键盘上下选择与高亮。'),
  stack('sonner', '交互原语', 'Sonner', 'sonner', 'notes', dep('sonner'),
    'Toast 通知：导入结果、动作应用与撤销、连接状态、错误提示。'),

  // 阅读与三维
  stack('three', '阅读与三维', 'three.js', 'three', 'slots', dep('three'),
    '3D 书架视图：自定义轨道控制（拖拽旋转 / 滚轮缩放）+ 射线拾取（点击选中、双击阅读、悬停高亮），按需懒加载。',
    { path: 'src/modules/library/ShelfView.tsx', contract: 'WebGLRenderer + Raycaster + CanvasTexture 书脊贴图' }),
  stack('fflate', '阅读与三维', 'fflate', 'fflate', 'import', dep('fflate'),
    'EPUB（zip）解包：解析 container / OPF，抽取元数据、封面图、章节正文与正文插图。',
    { path: 'src/modules/library/importers/epub.ts' }),
  stack('markdown', '阅读与三维', '自研 Markdown', 'Markdown.tsx', 'notes', '零依赖',
    '对话正文的 Markdown 渲染器：不引入 remark / marked，直接解析块级与行内语法，并按 DSH 的排版规格输出（标题层级、代码块 banner + 复制、表格、任务列表）。',
    { path: 'src/modules/chat/Markdown.tsx', tags: ['零依赖'] }),

  // 存储
  stack('idb', '存储', 'idb', 'idb', 'store', dep('idb'),
    'IndexedDB 轻封装：书库快照与浏览偏好的持久化（library / library:prefs / library:shelf / sessions / session:<id>:events），含旧 localStorage 自动迁移；写失败会回传布尔值，界面据此显示「未保存」角标。',
    { path: 'src/platform/storage/kv.ts', contract: 'loadLibrarySnapshot() / saveLibrarySnapshot() / loadKey / saveKey' }),
  stack('localstorage', '存储', 'localStorage', 'Web Storage', 'store', '原生',
    '仅存轻量偏好：主题（纸 / 墨）、阅读页字号与宽度、对话正文宽度、信任档、本地桥地址覆盖；书库与会话主体都在 IndexedDB。',
    { path: 'src/platform/' }),

  // Agent 与 DSH
  stack('dsh', 'Agent 与 DSH', 'DeepSeek Harness', '@deepseek-ai/dsh', 'agent', '0.1.2-rc.1',
    '华安背后的模型运行时。以**独立 DSH_HOME**（agent/dsh-home）运行，模型与独立 API Key 由书案配置，与全局 ~/.dsh 解耦；headless 会话日志同时提供真实 token 用量。',
    { path: 'npx @deepseek-ai/dsh --profile headless', tags: ['独立运行时'], contract: 'DSH_HOME + DEEPSEEK_API_KEY 注入' }),
  stack('bridge', 'Agent 与 DSH', '本地桥', 'server/dsh-bridge.mjs', 'command', '本项目',
    'Node 本地桥：接收 prompt + 上下文 + 工具清单 + 已观测结果 + 转录 → spawn dsh headless → 回收 message / toolCalls / suggestions 与 tokenUsage。',
    { path: 'server/dsh-bridge.mjs', contract: 'GET /health · GET|POST /config · POST /ask', tags: ['127.0.0.1:8790'] }),
  stack('deepseek-key', 'Agent 与 DSH', '独立 API Key', 'DEEPSEEK_API_KEY', 'agent', '—',
    '桥写入独立运行目录 _shuan.json（0600）并以环境变量注入子进程；不落浏览器、不回传接口。',
    { tags: ['密钥隔离'] }),

  // 字体与工程验证
  stack('fonts', '工程与验证', '字体', 'Sora · Source Serif 4 · IBM Plex Mono · Noto Serif SC', 'notes', 'Google Fonts',
    '书案界面用 Sora，阅读正文用 Source Serif 4 + Noto Serif SC，数据与代码用 IBM Plex Mono；对话与轨迹表面用 DSH 的系统 UI / SF Mono 栈（密集界面的清爽感），离线回退系统字体。',
    { path: 'index.html' }),
  stack('playwright', '工程与验证', 'playwright-core', 'playwright-core', 'outline', dep('playwright-core'),
    '开发期端到端验证：驱动本机 Chrome 无头模式，检查布局几何、交互链路、IndexedDB 持久化、计算样式（含令牌是否解析）与控制台报错。',
    { path: 'devDependency', tags: ['仅开发'] }),
]

/* ---------------- 数据流 ---------------- */

export interface FlowStep {
  label: string
  en?: string
  accent?: boolean
}

export interface Flow {
  id: string
  title: string
  en: string
  steps: FlowStep[]
  note: string
}

export const flows: Flow[] = [
  {
    id: 'agent-flow',
    title: '对话执行流',
    en: 'Agent Loop',
    steps: [
      { label: '用户输入', en: 'Composer', accent: true },
      { label: '会话事件', en: 'user.message' },
      { label: '拼装上下文', en: 'buildContext' },
      { label: '模型', en: 'driver.ask' },
      { label: '只读工具', en: 'runTool · 书案本地', accent: true },
      { label: '观测回灌', en: 'tool.result' },
      { label: '结构化动作', en: 'suggestions' },
      { label: '信任档', en: 'auto / confirm' },
      { label: '执行器', en: 'applyStewardAction', accent: true },
      { label: '书库', en: 'dispatch' },
      { label: '撤销', en: 'inverse action' },
    ],
    note: '书案是事实源：每个环节都写进 append-only 事件流。模型需要事实时先调只读工具（书案本地执行，不出网），得到结果后再给结论与动作；写动作按信任档落地（默认逐条确认、可切自动应用，并留反向动作，删除类必须确认）。',
  },
  {
    id: 'usage-flow',
    title: '用量与计时流',
    en: 'Usage & Timing',
    steps: [
      { label: '桥 /ask', en: 'prompt + tools', accent: true },
      { label: 'dsh headless', en: 'spawn' },
      { label: '会话日志', en: 'tokenUsage' },
      { label: '桥读取', en: 'readUsage', accent: true },
      { label: '事件', en: 'assistant.message' },
      { label: '底部信息条', en: '复制 · 用量 · 用时 · 时间' },
    ],
    note: 'DSH headless 不把用量打到 stdout，但会写进独立 DSH 目录的会话日志；桥按 mtime 读取本次调用对应的文件，回传真实 token 用量与上下文分解。模型步与工具的真实耗时由书案在循环里计时。',
  },
  {
    id: 'reading-flow',
    title: '阅读流',
    en: 'Reading Flow',
    steps: [
      { label: '文档', en: 'Document' },
      { label: '阅读器', en: 'Reader · 按 kind' },
      { label: '划词', en: 'Selection' },
      { label: '批注', en: 'Annotation', accent: true },
      { label: '书库', en: 'library store' },
      { label: '批注面板', en: 'NotesPanel（笔记页仍为占位）' },
      { label: '华安可见', en: 'notes.list' },
    ],
    note: '统一内容模型 → 阅读器渲染 → 划词生成批注并写入书库（不再是阅读器私有状态）→ 阅读页右栏、壳层「笔记」入口与华安的 notes.* 工具读到的都是同一份数据。',
  },
  {
    id: 'library-flow',
    title: '书库查询流',
    en: 'Library Query',
    steps: [
      { label: '字段注册表', en: 'fields.ts', accent: true },
      { label: '条件', en: 'filters · AND/OR' },
      { label: '排序', en: '多关键字' },
      { label: '分组', en: '单字段' },
      { label: '视图', en: '表格 / 列表 / 卡片 / 3D' },
      { label: 'Agent', en: 'library.search', accent: true },
    ],
    note: '同一套查询模型同时服务三处：图书馆工具栏（多条件筛选 / 多关键字排序 / 单字段分组）、活动条件条与备份文件、以及华安的 library.search 工具——所以「让华安筛出评分 ≥ 4 的在读技术书」和手动筛选走的是同一条路径。',
  },
  {
    id: 'data-flow',
    title: '持久化与备份流',
    en: 'Persistence',
    steps: [
      { label: '书库状态', en: 'reducer' },
      { label: '会话事件', en: 'append-only' },
      { label: 'IndexedDB', en: 'library · prefs · sessions · events', accent: true },
      { label: '备份 JSON', en: 'buildBackup' },
      { label: '恢复 / 合并', en: 'parseBackup' },
    ],
    note: '书库快照、浏览偏好（library:prefs，含搜索词）、3D 书架视角（library:shelf）与会话事件流防抖落进 IndexedDB（防抖 150–400ms）；偏好独立成小键，大快照写失败也不影响「进来即还原」。注意两条链的边界不同：**备份 JSON 只打包书库（书籍 / 分类 / 批注 / 查询条件）**，不含会话事件、浏览偏好与信任档；导出会剥离会话态文件 URL，导入时校验字段与运算符白名单，旧版快照自动迁移。',
  },
]

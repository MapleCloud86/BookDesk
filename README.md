# 书案 · 阅读工作台

> 一切皆面板 · 阅读有迹可循

一个**可插拔、可扩展**的阅读工作台框架。正文渲染、批注、目录、引用与智能体（Agent）等能力均由插件组合而成，内核保持极小，边界由契约定义。视觉风格参考 [DeepSeek Harness](https://www.deepseek.com/harness/)（极简、开发者友好、中文为主），并引入「朱批」这一中文阅读传统作为设计语言——纸、墨、朱红。

界面以 **Agent 交互为主**：整体是「左栏列表 + 右主区单页」——左栏主功能区是 新对话 / 图书馆 / 笔记 / 插件 / Skills 五个扁平条目，下面是历史对话列表；右主区展示所选主体内容，对话区自带「对话 / 上下文 / 轨迹」视图 Tab，跨页共享同一个会话。

> 想知道**为什么长成这样**（迭代过程、拍板过的决策、当前边界与已知缺口、工程坑）看 [`docs/产品演进与现状.md`](docs/产品演进与现状.md)；本文只讲现状与用法。

## Mac 客户端

Electron 客户端复用现有阅读与 Agent 界面，最低 macOS 14。开发启动使用 `npm run desktop`；构建安装包使用 `npm run package:mac`，仅生成 app 使用 `npm run package:mac:dir`。应用内含所需运行资源，用户无需安装 Node 或运行终端命令。开发构建默认未签名、未公证；Apple 配置与正式发布步骤见 [Mac 与 iCloud 配置](docs/Mac与iCloud配置.md)。

桌面数据保存在应用专用数据目录：本机 SQLite 保存书库、批注与对话，原文件及正文附件按摘要独立保存。页面使用固定应用来源，重启保留本机主题与信任档；DSH 的 home/workspace 与安装位置分离。正常退出前等待界面保存，再停止桥与 DSH。已有浏览器数据不会自动出现；请在原版设置中导出完整数据，再在空桌面书库执行“首次迁移到桌面书库”。旧数据不删除，已有书籍或对话时拒绝首次迁移。

iCloud 使用 CloudKit 私有数据库，开启后同步书籍信息、原文件、正文块、阅读位置、批注和对话历史；窗口偏好、信任档、模型 Key、译文缓存及 DSH 运行目录仅本机。先保存本机再后台同步；删除不会被离线编辑恢复，并发笔记保留版本供用户选择，历史合并不重新执行 Agent 动作或导航。阅读锚点与最远进度分别记录。账号变化会暂停同步并保留本机数据。

**当前开发版未配置 Apple 容器/profile，界面会明确显示 iCloud 不可用；离线功能可使用。** 本机副本与失败恢复验证不等于真实 iCloud 联调。配置完成后需在两台真实 Mac 上验证上传、下载、离线并发、删除与账号变化。

验收命令：`npm run verify:desktop`（自行起隔离 Electron/桥）、`npm run verify:sync`（隔离 SQLite 副本与 Swift 编译）。

## Web 发布模式

游客直接体验，默认提供 3 本可阅读的示例书，允许导入 EPUB/PDF。书籍原文件、进度、批注与对话仅保存在此浏览器；刷新保留，清理网站数据或换设备不会恢复。使用 AI 时，提问、近期历史和相关书籍内容会经服务端交给模型。游客设置入口隐藏，服务端同时禁止读取和修改配置。

主人使用预设账号密码登录（无公开注册），私人书库、原文件和对话保存在服务端 SQLite，支持不同浏览器登录读取。密码使用 scrypt，cookie 为 HttpOnly；正式 HTTPS 部署加 Secure。API Key 留在服务端，默认沿用书案现有独立配置或 SHUAN_DEEPSEEK_API_KEY。

启动要求 **Node.js 24**（使用内置 node:sqlite，目前 Node 会输出 experimental 提示）。先执行 `npm ci` 与 `npm run build`，再设置环境变量后运行 `npm run start:web`：

**本机体验 Web 版也要使用 `npm run start:web`。** `npm start` 和 `npm run dev` 打开的 `5173` 页面属于原本地模式，不显示主人登录、游客额度或游客设置限制。Web 版默认打开 **http://127.0.0.1:8787**，不要沿用原来的 `5173` 页面。

macOS 默认 zsh 可直接执行以下命令，密码输入不会显示在终端，也不会进入命令历史：

```zsh
npm run build
export SHUAN_OWNER_NAME=owner
read -rs 'SHUAN_OWNER_PASSWORD?设置主人密码（至少 12 位）: '
export SHUAN_OWNER_PASSWORD
npm run start:web
unset SHUAN_OWNER_PASSWORD
```

打开 Web 地址后，左栏应显示游客身份、每日剩余次数和“主人登录”，图书馆应有 3 本示例书，设置入口隐藏。主人登录后显示私人空间。已有本地书库需要通过下文的完整数据导出与首次迁移导入。

账号初始化后，后续只需在代码更新时重新 `npm run build`，再执行 `npm run start:web`；无需重复设置密码。

| 变量 | 用途 |
| --- | --- |
| SHUAN_OWNER_NAME | 首次启动的主人账号，默认 owner |
| SHUAN_OWNER_PASSWORD | 首次启动必填，至少 12 位；可从服务管理器的私密环境注入，不写入前端或仓库 |
| SHUAN_WEB_DATA | 持久数据目录，默认用户家目录下 .shuan-web；不要放在 dist 或公开静态目录内 |
| SHUAN_WEB_PORT / SHUAN_WEB_HOST | 默认 8787 / 127.0.0.1 |
| SHUAN_WEB_ORIGIN | 页面实际来源，例如 https://books.example.com；本机默认 http://127.0.0.1:8787 |
| SHUAN_TRUSTED_PROXIES | 可信反向代理 IP，逗号分隔；默认不相信客户端转发头 |
| SHUAN_GUEST_DAILY_TOTAL | 全站游客每天总提问上限，默认 1000；不影响主人 |

首次初始化完成后可撤下密码环境变量，后续登录使用数据库中的哈希；如再次设置该变量并重启，会更新预设账号密码并撤销已有主人登录会话。数据库、配置与运行记录属于持久数据，升级时保留该目录；部署不自动迁移个人书库。

大陆部署可使用常驻 Node 服务及 HTTPS 反向代理；本模式不依赖海外登录、邮件或云数据库服务。域名、服务器与备案按实际部署情况处理。代理需保留 Host，关闭 SSE 缓冲，并允许长连接；公开地址必须配置 HTTPS。不要将内部桥端口单独代理到公网。若启用可信代理，代理必须覆盖 X-Real-IP 为实际客户端 IP，不能透传用户提供的值。

额度按北京时间零点重置：每位游客每天 10 次用户提问，工具调用不额外计数。服务端原子预占、请求去重，运行时启动失败释放次数；已进入执行的失败或取消仍计次。每个身份同时执行一轮；游客单次输入最多 16000 字符，单轮最多 180 秒；默认同一网络每天最多 100 次游客提问。匿名身份可被清理或更换，不能保证严格按自然人计数，因此配合网络及全站总量限制。主人无每日次数限额，但仍受服务资源和单轮超时约束。

每个身份使用独立桥、MCP 与 DSH 目录，空闲十分钟回收进程；下次首轮附带最多 24 条、12000 字符的近期对话摘录，并非无限历史恢复。游客运行时可能留下执行记录，当前版本不自动删除这些诊断目录；运营时应明确保留周期。游客与主人书库分开，登录切换不自动迁移游客内容。

原本地书案在设置中选择“导出完整数据（含对话）”，然后在 Web 主人设置中执行“首次迁移到私人空间”。已有书籍或对话时拒绝首次迁移，不覆盖现有数据。旧版本只保存临时地址的 PDF 需重新导入。完整数据迁移及单次保存限制 100 MiB（含原文件编码）；超出时明确报错。并发修改按版本拒绝覆盖，出现保存冲突时先导出当前数据，再刷新重试。主人译文缓存包含列表项与图注，保存接口与完整备份导入使用同一键名规则，支持翻译单位的 `#` 标识。

备份应覆盖 SHUAN_WEB_DATA：停服后复制整个目录，或通过 SQLite 一致性备份机制生成数据库快照并备份配置和运行文件。设置页的完整导出包含书库与对话，不包含密码、会话 cookie 或模型 Key。完成代码改造不等于已部署公网。

验收：`npm run verify:web` 自行启动隔离 Web 服务与浏览器，检查游客导入/刷新、限额、设置权限、主人迁移与跨浏览器数据、退出隔离；`npm run verify:web:runtime` 在独立临时目录验证两套真实 DSH/MCP（假 Key，不消耗模型额度）。

## 快速开始

```bash
npm ci             # 安装依赖（DSH 从仓库内文件安装）
npm start          # 同时启动前端与本地桥（http://localhost:5173）
npm run dev        # 仅前端开发服务器（默认 http://localhost:5173）
npm run build      # 类型检查 + 模块边界与文档守卫 + 生产构建
npm run preview    # 预览构建产物
```

首次启动后，在设置页填写书案专用 API Key。`npm start` 退出时会停止它启动的服务；任一服务启动失败也会停止另一服务。需要修改桥代码时，仍可分别运行 `npm run agent`（自动重启）与 `npm run dev`。

改这个仓库的人（或 Agent）先读 `AGENTS.md`：交付前必跑哪些验收脚本、哪些是硬边界、迭代后必须同轮同步什么，都在那里；能机器检查的规则已经写进 `scripts/check-boundaries.mjs`（R1–R12，随 `npm run build` 强制）。

## 设计概念

| 元素 | 说明 |
| --- | --- |
| **纸 / 墨** | 暖白纸面 + 暖黑墨色，双主题（`paper` / `ink`），经 `light-dark()` 切换 |
| **朱批（主色）** | 朱红，用于划词高亮、批注、当前面板高亮——呼应「朱笔圈点」的阅读传统 |
| **结构蓝** | 预留给 Agent / DeepSeek Harness 血统的结构色 |

## 架构：一切皆面板

**模块化的主维度是业务实体**（图书 / 笔记 / 阅读 / 对话 / 华安），技术分层只是模块内部的实现细节。
每个模块拥有自己的实体与状态，对外只暴露一个端口 `index.ts`；跨模块必须走端口，规则由 `scripts/check-boundaries.mjs`
在 `npm run build` 里强制校验（违规即构建失败）。

```
src/
  platform/          —— 平台层：注册表、扩展契约、UI 原语、通用 KV、主题、路由、面板宿主契约
    contracts.ts       扩展契约（Reader / Panel / Command / Agent）
    content.ts         跨模块共享的内容模型（Document / Block / Outline）
    panel-host.tsx     面板宿主契约（文档 + 批注交互 + 跳转）
    registry.ts        模块级注册表（幂等注册）
    slots.tsx          插槽渲染
    ui/                shadcn 原语 + 图标
    storage/kv.ts      通用键值存储（不认识任何业务类型）
    theme.tsx · router.ts · utils.ts · prefs.ts

  modules/
    library/         —— 图书管理：Book / Category · 字段注册表 · 查询引擎 · 四视图 · 属性栏 · 导入 · 备份 · 种子
      index.ts          端口：useLibrary / 查询引擎 / Inspector / HomePage / 存储与备份
      reducer.ts        状态与动作（纯函数）
      selectors.ts      派生选择器（纯函数，可在 Node 直接单测）
      storage.ts        键位：library / library:prefs / library:shelf + 旧版迁移
    notes/           —— 笔记（**预留**）：只放 Annotation 类型 + NotesPort 契约 + 批注面板；实现暂由 library 代管
    reading/         —— 阅读：工作台状态 · 阅读器（按 kind 分发）· 英译中双语对照（translate/）· 目录 / 引用面板 · 阅读外壳 · 命令面板
    chat/            —— 对话：会话与 append-only 事件流 · 对话主区（三视图 Tab）· 轨迹 · 书籍实体与 @ 提及 · Markdown
    agent/           —— 华安：多步循环 · 9 只读工具 · 12 结构化动作 · 信任档 · 上下文拼装 · 驱动 · 内置技能

  app/               —— 装配层：App 路由 · 左栏壳层 · 页面（笔记 / 插件 / Skill / 设置）· 插件引导 · 系统架构页
  styles/            —— 设计令牌（tokens / dsh-surface / base / shadcn）
```

依赖白名单（由校验脚本强制）：

| 模块 | 允许依赖 |
| --- | --- |
| library | notes（仅 Annotation 类型）· platform |
| notes（预留） | library（迁移期：端口实现委托）· reading（迁移期）· platform |
| reading | library · notes · platform |
| chat | agent · library · notes · platform |
| agent | library（经 AgentDataPort 只读面）· notes · platform |
| app | 任意模块端口 + platform |

## 状态订阅模型（性能）

书库状态不在 React context 里广播，而是放在一个**外部小 store**（`modules/library/store.tsx` 的
`createLibraryStore`）里，组件用 `useSyncExternalStore` 的**选择器**订阅自己需要的切片：

| Hook | 订阅内容 |
| --- | --- |
| `useLibrarySelector(sel, isEqual?)` | 任意切片（默认 `Object.is`，配 `shallowEqual` 比对象形状） |
| `useVisibleBooks()` | 可见书 + 分组（只随书库数据 / 查询条件变化重算） |
| `useSelection()` · `useSelectedBooks()` · `useLibraryStats()` · `useActiveQuery()` | 选择态 / 统计 / 生效查询 |
| `useBook(id)` · `useInspectBookId()` | 单本 / 正在检视的书 |
| `useLibraryActions()` | **稳定引用**的 dispatch / getState / optionsFor / annotationsFor（只订阅操作的组件永不重渲染） |
| `useLibrary()` | 迁移期兼容的全量订阅（已无消费者，标注 deprecated） |

需要"读一次当前状态"的地方（发消息、应用或撤销动作、导出备份）用 `actions.getState()`，不订阅。

重子组件（Toolbar / 表格 / 列表 / 卡片 / 属性栏 / 导入弹窗）用 `React.memo` 包住，父组件重渲染不再连带它们。

**开发期渲染探针**：`src/platform/dev-profiler.tsx` 提供 `useRenderProbe('名字')` 与 `<DevProfiler id="…">`，
dev 构建下在控制台读 `__shuanProfiler.report()`（`renders` = 各组件渲染次数，`commits` = 各子树提交耗时），
`__shuanProfiler.reset()` 归零。生产构建是零开销透传——性能改动请用它给数据，别靠感觉。

## 界面结构：左栏列表 + 右主区

```
┌ 左栏（列表） ────────┬ 右主区（单页，展示左栏选中项的主体内容） ─────────┐
│ 书案                  │ 对话    → 会话头部 + 视图 Tab：对话 / 上下文 / 轨迹  │
│ ── 主功能区（图标+文字）│ 图书馆  → 书库主体页面（工具栏 + 视图 + 属性栏）    │
│   ✎ 新对话            │ 笔记    → 批注记录（当前为入口占位）                │
│   ▤ 图书馆            │ 插件    → 插件扩展系统（已注册扩展 + 加载计划）      │
│   ✎ 笔记              │ Skills  → 内置技能列表，点击即在对话里下达           │
│   ▣ 插件              │ 设置    → Agent 运行时 / 数据 / 外观 / 开发者      │
│   ✦ Skills            │                                              │
│ ── 历史对话            │                                              │
│   会话 A / 会话 B …     │                                              │
│ 底部：连接状态 + ⚙ 设置 │                                              │
└──────────────────────┴──────────────────────────────────────────────┘
```

左栏只有一层：主功能区是五个扁平条目（图标 + 文字），其下是历史对话列表，不出现分组标题嵌套。

路由：

| 路由 | 右主区内容 | 说明 |
| --- | --- | --- |
| `#/` | 对话 | 会话视图 Tab（对话 / 上下文 / 轨迹），形态对齐 DSH 对话界面 |
| `#/library` | 图书馆 | 书库主体页面：搜索/筛选/分组/排序 + 表格/列表/卡片/3D 书架 + 选中后的属性栏 |
| `#/notes` | 笔记 | 批注记录入口（占位，后续补跨书检索与聚类） |
| `#/plugins` | 插件 | 已注册的阅读器 / 面板 / Agent / 导入器 / 命令 + 插件目录加载计划 |
| `#/skills` | Skills | 内置技能，点「在对话里使用」把指令注入当前会话输入框 |
| `#/settings` | 设置 | 独立 DSH 运行时（目录 / 模型 / API Key）、数据备份、外观、开发者 |
| `#/read/:id` | 阅读器 | 独立整页：文本 / EPUB 工作台（目录 / 批注 / 引用）或 PDF。**阅读页只做阅读**：不挂 Agent、不把会话绑到书上、顶栏也不放「对话」入口。返回入口只有目录面板标题左侧那一个，按来路落点（默认「返回图书馆」，从笔记来则「返回笔记」）|
| `#/architecture` | 系统架构 | 独立整页，入口在「设置 → 开发者」 |

要点：

- **左栏是唯一的导航**：图书馆不再自带左分类栏，智能分类 / 分类 / 格式 / 标签筛选都收进工具栏的「筛选」浮层；
- **对话视图 Tab 复用 DSH 对话界面的页签规格**：`gap 36px`、`13px/500`、激活态下划 2px 圆角条（颜色取结构蓝，对应 DSH 的 business-primary）；
- **对话内容展示同样按 DSH 规格实现**（见下节）；
- **会话事实源在书案侧**：每次对话按 append-only 事件流保存到书案（本地/游客 IndexedDB，Web 主人 SQLite；`sessions` + `session:<id>:events`）。DeepSeek Harness 只作执行引擎——回复转成 `assistant.message`、动作转成 `proposal.create`，你在卡片或「轨迹」检查器里点「应用」后才由 `applyStewardAction` 写书库。
- **会话按需创建（懒建）**：点「新对话」只是回到**草稿态**——列表里不会多出条目；直到第一条消息真正落库时才创建会话，标题取该条消息的前 18 字。启动时会顺手清掉历史遗留的空会话（连同其事件键），所以「发出一句话」和「历史里多一条」始终一一对应。
- **历史列表的运行指示**：正在跑的那一轮会在对应会话行显示一个 DSH 同款脉冲点（8px 圆点、1s ease-in-out 交替淡入淡出，取自 DSH InputBar 的 `pending` 点），标题同时转为结构蓝；运行状态活在模块级状态里（`bridge-state.ts`），所以切到图书馆/阅读页也照样显示。**删除会话需二次确认**：走 shadcn Dialog（`src/platform/ui/confirm-dialog.tsx`，可复用的受控确认框；朱批色确认键、默认焦点在取消上），文案写明事件流会一并删除、不可撤销 —— 不再用系统弹窗。
- **会话是工作台级的，不绑定某一本书**：主界面对话面向整个书库（筛选 / 整理 / 查询），阅读页只做阅读、不挂 Agent——两者的定位不同，因此不再有「当前正在读」这类隐式上下文：`SessionLink` 与阅读页的自动关联已移除。需要某一本书时由用户 `@` 显式提及（写进 `user.message.mentions` 并加进 prompt 前缀），或让 Agent 用只读工具去书库查。

## 扩展点

所有扩展点都在 `src/platform/contracts.ts` 声明，通过 `src/platform/registry.ts` 注册。

### 1. 阅读器（Reader）

EPUB / 文本默认使用**横向翻页**，顶部操作组的「阅读模式」可切换为纵向滚动，选择会保存在本机（旧偏好未指定模式时也默认横向）。底部按钮、左右方向键、PageUp / PageDown 和横向滑动均可翻页；Home / End 到首尾页。输入批注或操作表单时不会抢占方向键。

正文左上角的可展开图标组仅收拢翻页模式、排版与双语功能；目录、搜索、主题及侧栏保持整页顶栏原位，专注阅读保持正文顶部右侧。鼠标悬停或键盘聚焦显示文字，触屏首次点击展开、再次点击执行；窄屏可横向滑动操作组，展开不改变正文位置。组件来自 Spectrum UI 的官方 registry，采用 Motion，来源与许可证保存在 `vendor/spectrum-ui/`。

阅读页的“排版”面板集中调整字体、字号、行距与正文宽度。默认黑体、19px 与 1.8 倍行距；字体可选黑体（思源黑体）、宋体（思源宋体）、霞鹜文楷屏幕阅读版及系统字体。三份开源字体随应用提供，首次选用按需加载，之后使用浏览器缓存；加载期间显示备用字体，失败可重试。字体来源及许可证见 `public/fonts/README.md`。偏好保存在当前浏览器。

EPUB 保留章节、引用、图片与图注层次，并从原书样式提取居中/右对齐、标题/副标题/题记/图注语义；普通短句不猜测为标题。原书的字体、巨大边距和行距不直接应用。排版层次按章节一次提取，共用样式表复用解析结果，避免每个段落重复遍历所有样式。已有 EPUB 若保存了原文件，会在阅读时按原段落 ID 与文本匹配恢复层次，无需重新导入；不改写原文或批注。

页数由当前窗口、字体、行距、字号与正文宽度动态计算；调整排版或切换模式时按当前段落定位，阅读进度继续回写书库。目录和批注定位均适配横向页码。

文字型 PDF 默认进入同一阅读器，支持字体、横向分页、双语与批注。正文的「查看原页」和顶栏「原版」打开对应原页，返回时保留阅读位置。PDF 导入时即生成第一页封面，并完成首次正文 / 插图转换，批量文件依次处理并显示页数进度；完成后再开始阅读会复用缓存。初始化失败仍保留原文件，并在导入结果中提示可重试或用原版。旧书或缺少有效缓存时，点击开始阅读后留在当前页完成准备，显示进度并允许取消；成功后直接进入阅读版。直接打开阅读链接同样先准备，不显示原版；失败或全书不适合重排时，可重试或明确选择「使用原版阅读」。衍生正文带转换版本与原文件 SHA-256 摘要，随书库保存（游客 IndexedDB、主人 SQLite），刷新复用，原 PDF 不覆写。旧版仅含文字的 PDF 缓存会在下次阅读时自动升级，无需重新导入；已有含图缓存只补生成第一页封面并复核旧图形提示，不重做全文。PDF 封面保存完整第一页的压缩缩略图，已有真实封面保留。

PDF 转换清理重复页眉页脚、合并断行并保守识别标题；嵌入图片按相邻段落位置加入正文，混合文档中的独立图片页也保留。图片从实际绘制结果截取，保留裁剪与旋转，以压缩图片随正文保存；逐页处理并限制渲染边长和像素，避免缓存完整高清页面。图形提示按实际绘制范围判定，排除裁剪区域、整页矩形背景、细线和小装饰；真实矢量图形或图片提取失败仍提示查看原页。旧缓存下次阅读只复核带提示的页面，去除误报并保留正文、插图、目录和批注锚点。多栏、竖排、乱码与无文本页保留原页入口，全书无法可靠抽取则提示使用原版，由用户点击后打开。首版不做 OCR 或复杂表格重建。原版仍使用浏览器查看器，其内部滚动位置不能反向同步到阅读版。PDF.js、worker、中文字符映射与标准字体均由本站提供，不使用外部 CDN。转换程序请求带升级标识，避免浏览器继续使用旧服务缓存的错误文件类型；转换失败区分程序加载、密码保护与文件解析，并可展开查看具体原因。

工具栏的**双语**开关给英文正文补中文对照：只翻「视口 ± 一屏」里的段落（整本书的正文是一次载入的，不做整本预译），译文以只读的一行挂在原文之下，中文与纯符号段落不进队列。译文来自 Google 翻译的公开端点，不需要配置 Key；结果按原文内容缓存在本机，重读或刷新不再重复请求。横向翻页下译文入场会改变分栏长度，阅读器会显式把当前段落拉回页首——不会读着读着跳走。开关默认关闭，状态随其它阅读偏好一起记住；译文不可划词批注，批注锚定的永远是英文原文。

按内容类型 `kind` 注册正文渲染器：

```ts
import { registerReader } from '@/core/registry'

registerReader({
  kind: 'markdown',           // 匹配 Document.kind
  name: 'Markdown 阅读器',
  component: MarkdownReader,  // ComponentType<ReaderContext>
})
```

### 2. 面板（Panel）

挂到 `left` / `right` / `bottom` 三个插槽之一：

```ts
import { registerPanel } from '@/core/registry'

registerPanel({
  id: 'my-panel',
  name: '我的面板',
  slot: 'right',
  order: 50,
  component: MyPanel,
})
```

### 3. 命令（Command）

进入命令面板（⌘K）：

```ts
import { registerCommand } from '@/core/registry'

registerCommand({
  id: 'my-command',
  title: '执行某事',
  group: '其他',
  run: () => { /* ... */ },
})
```

### 4. Agent（预留给 DeepSeek Harness）

Agent 采用**命令式挂载**契约，不依赖任何单一前端框架：

```ts
export interface AgentExtension {
  id: string
  name: string
  mount(hostEl: HTMLElement, host: AgentHost): void | (() => void)
}

export interface AgentHost {
  getActiveDocument(): WorkbenchDocument | null
  getSelection(): AgentSelection | null
  getAnnotations(): Annotation[]
  dispatch(action: AgentAction): boolean
}
```

`mount` 接收一个宿主 DOM 节点并返回清理函数，因此既能挂 React 组件，也能挂 iframe、或任何第三方运行时（如 DeepSeek Harness 的 Web UI）。

### 5. 导入器（Importer）

按格式注册书籍导入器（新增一种格式只需多注册一次）：

```ts
import { registerImporter } from '@/library/importers'

registerImporter({
  format: 'epub',
  name: 'EPUB 导入器',
  import: async (file) => ({ title, author, blocks, outline, file }),
})
```

## 对话展示（对齐 DSH）

对话区与轨迹区挂同一个表面令牌类 `.dsh-surface`（`src/styles/dsh-surface.css`）：**结构与效果照 DSH，配色用书案**。

- **配色（书案）**：文字层级 → `--text / --text-2 / --text-3 / --text-faint`；分层底色 → `--surface / --surface-2 / --surface-3 / --bg-reader`；描边 → `--line / --line-strong` 的四档透明度；主色 → `--structural`（结构蓝，DSH 血统）、`--accent`（朱批）、`--gold`（金）。切换纸/墨主题时整体跟随。
- **效果（DSH）**：0.5px 细线体系、`interactive-bg-hover/active` 的行交互、sticky 表头与 30px 行高、回合导轨与 2px 回合分隔、`8px/10px` 等宽标签芯片、开关控件、上下渐隐遮罩、运行中扫光、类别标签体系。
- **类别色（书案语义）**：用户 = 朱批 `--accent` · 助手 = 结构蓝 `--structural` · 工具 = 金 `--gold` · 建议 = 结构蓝深 `--structural-strong` · 错误 = 朱批深 `--accent-strong`。

具体的排版与间距取值：

| 元素 | 规格 |
| --- | --- |
| 正文列 | 宽 `clamp(680px, 对话列宽 × 0.64, 920px)` 居中；滚动区 padding `16px 32px`；流元素间距 `8px` |
| 用户消息 | 右对齐气泡，`14px/22px`、`border-radius: 22px`、`padding: 10px 16px`、`white-space: pre-wrap`；宽度上限 `min(列宽 × 0.702, 82%)`；底色取书案朱批淡色 `--accent-soft` |
| 助手消息 | 无气泡，直接渲染 Markdown；**底部信息条**（对齐 DSH 的 actions 行，28px 高、gap 8）：`复制`（28px 圆钮，复制后变 ✓）· **用量芯片**（`11,052 tokens`，点开是 DSH 式明细面板：输入未缓存 / 输出 / 缓存读 / 缓存写 / 合计 + 上下文分解 系统·工具·消息 + 上下文窗口，网格 `minmax(76px,auto)` 右对齐等宽数字）· `用时 2.1s` · `15:38` |
| 工具调用（对话区） | **轻量单行**（不加类别芯片）：折叠箭头/扳手图标 + 工具名（DSH 同款等宽 12px，**内置工具 `library.* / book.* / notes.* …` 用结构蓝 + 500 字重**，对应 DSH 对自家 `cordis_` 工具的处理）+ 2px 分隔点 + 13px 灰色参数/结果摘要；运行中带扫光；点击展开结果（0.5px 描边 + 12px 圆角 + `16px 20px` 内边距，max-height 360px） |
| 标题 | h1 700 21/30 · h2 700 19/28 · h3 700 18/26 · h4–h6 600 14/24；`margin: 32px 0 16px`（h4 起 16px） |
| 段落 / 列表 | 段落 `margin: 16px 0`、行高 24px；列表 `padding-left: 18px`，项间距 6px，嵌套 4px，`::marker` 用次级灰 |
| 引用 / 分割线 | 引用左 2px 竖线 + `padding-left: 14px`；`hr` 高 0.5px、`margin: 32px 0` |
| 行内 code | `border-radius: 6px`、`padding: 0 5px`、字号 `0.875em`、底色 DSH `markdown-inline-code` |
| 代码块 | 容器 `border-radius: 12px` + 顶部 banner（语言标签 + 复制按钮）、正文 `11px/19px` 等宽、底色 `markdown-code-block` |
| 链接 | 取 DSH business 蓝（`#4176e6` / `#679efe`），hover 下划线、focus 有 2px 光环 |
| 表格 | 13px、单元格 `padding: 10px 16px`、行下 0.5px 分隔线、表头 500 字重、横向可滚动 |
| 工具调用 | 合成一行：序号图标 + 工具名（400 字重）+ 2px 分隔点 + 13px 灰色参数摘要（省略号）；点击展开结果卡片（`0.5px` 描边、`12px` 圆角）；运行中带 DSH 同款扫光动画 |
| 思考中 | DSH `turnStatus` 同款渐变文字 shimmer（1.8s 循环） |
| 待确认卡片 | 取自 DSH 审批卡：20px 圆角、顶部色带 + 圆点；自动应用为结构蓝带、删除类为红带（`需确认`） |
| 书籍实体（@ 引用：输入框与正文） | 输入框里打 `@` 唤起候选菜单（对齐 DSH 的输入触发菜单：20px 圆角、`max-height 320px`、贴输入卡上沿 4px、40px 行高、选中行 hover 底色），空查询给「最近在读」8 本，输入关键词按**标题前缀 → 标题包含 → 作者 → 标签**排序过滤；`↑ ↓` 选择、`Enter/Tab` 插入、`Esc` 关闭，插入后草稿里是 `@《书名》` 并把光标落在其后。**输入框里也把 `@《书名》` 画成同一款芯片**：真实 textarea 保留（中文输入法、光标、选区、撤销都是原生），文字设为透明、光标与选区可见，下层用排版完全一致的镜像层渲染芯片，芯片宽度按原文 token 的**实测宽度**（canvas measureText）钉住，因此换行与光标位置始终对齐（实测 textarea 与镜像层的 scrollWidth/scrollHeight 完全一致，滚动同步）。发送时把提到的书以 `mentions: [{id, title}]` 写进 `user.message` 事件，并在给模型的 prompt 前加 `[提及书籍：doc-paper《…》]`。正文里 `@《书名》` 渲染成**书籍实体芯片**（DSH 的 ReferenceChip 规格：22px 高、圆角 6、内联 flex；书案的差异化是左侧带封面色块与封面单字）。**点击不跳转阅读页，而是在右侧打开属性栏**——由壳层统一挂载 `Inspector`，图书馆也使用同一栏（进度 / 评分 / 分类 / 标签 / 元数据，可编辑，带关闭按钮；窄屏 <980px 自动收起）。**书名完整显示、不省略**：芯片不设宽度上限，放不下时在芯片内部换行；候选菜单里的书名同样不截断。输入框里的实体**不显示 `@`、不加底色**，只用**加粗 + 结构蓝**区分（保留小封面图标，盒宽钉在原文 token 宽度上——没有底色时多出的内容向外溢出、不可见，后续文字仍严格对齐）；**删除是整体的**：退格或 Delete 命中 `@《书名》` 时一次删掉整块，选区只要碰到芯片就连同整个芯片删除，不会退化成文字。对齐方式：芯片与原文 token 的宽度差**按 token 实测补偿**（`margin-right = token 宽 − 芯片自然宽`，实测 ±5–12px，源于 Chrome 对全角标点的压缩），因此书名完整显示、后续文字与光标位置仍与 textarea 精确一致（实测差 0px），书库里查不到时转为划线降透明的失效态；助手回复的 Markdown 行内同样识别 `@《书名》`（查不到 → 失效态）。**助手自然写出的 `《书名》` 也成芯片，但用更大的卡片**：封面 + 书名 + 作者·分类 + 「格式 / 阅读状态 / 评分 / 批注数」四枚标签，仍是内联 flex，照旧随文字换行、不打断段落；**只有命中书库才渲染**，命中不了就保持原文——解析逐级放宽：精确 → 归一化（全角/标点/空白）→ 主标题（`：`·`(` 之前）→ 包含关系；因为模型是读到工具结果里的全称再自然简写的（实测 `携驴旅行记 (译文随笔)` → 《携驴旅行记》、`创新设计:如何打造赢得用户的产品、服务与商业模式` → 《创新设计》），只比相等会让绝大多数书籍实体渲染不出来；**歧义（同时命中多本）一律保持原文**，宁可不成卡片也不挂错书。卡片内「书名最多两行、整卡最大 420px」（导入书的标题常上百字），完整标题在悬停提示与右侧属性栏里都能看到——模型引用的《论语》这类库外书名不该让整篇文章挂满失效标记；表格单元格里自动降级成紧凑芯片，免得撑高行高；点击与芯片同义（右侧属性栏打开这本书），键盘 Enter/Space 同样可触发 |
| 输入卡 | 圆角 22px、`max-width: 列宽 + 32px`、`0 0 0 0.5px var(--cv-l2)` 细描边 + DSH 柔和阴影、文本域 14px/24px，右下角圆形品牌色发送键 |
| 正文宽度把手 | 与 DSH 一样**默认就有**：正文列两侧各一条 40px 把手（`left/right: calc(50% ± 列宽/2 + 24px)`，z-index 8、`col-resize`）。悬停/拖拽时出现 **3px 圆角长条**，两端各 52px 渐隐、中心 ±12px 实心，位置骑在指针 Y 上（`--pointer-y` 跟随鼠标上下滑动）；拖拽按 DSH 的 `outwardWidth` 计算（`base + 向外位移 × 2`，pointer capture + rAF 节流），落盘到 `localStorage['shuan.chatWidth']`，输入框旁显示「宽度 Npx · 自适应」可一键回到自适应 |

Markdown 由 `src/modules/chat/Markdown.tsx` 零依赖渲染（标题 / 段落 / 列表 / 引用 / 分割线 / 行内 code / 粗斜体 / 链接 / 围栏代码块 + 复制 / GFM 表格 / 任务列表），样式在 `src/modules/chat/markdown.module.css`，对话骨架在 `src/modules/chat/conversation.module.css`。所有取值都用 `light-dark()` 同时给到浅色与深色，切换纸/墨主题时自动跟随。

### 轨迹 Tab（对齐 DSH Trajectory）

轨迹视图按 DSH 的 Trajectory 页签复刻：**回合感知的事件台账 + 可交互时长总览**（`src/modules/chat/Trajectory.tsx`、`trajectory.module.css`）。

| 区块 | 规格与交互 |
| --- | --- |
| 工具栏 | sticky 30px、底部 0.5px 分隔；`时长`（等宽 ⇄ 真实时长）· `实际时间`（是否压缩空闲）· `轮次`（⊞/⊟ 全部收起展开）· `调用`（折叠工具调用）· 右侧搜索框（22px、4px 圆角；不匹配的记录在时间轴上压到 14% 不透明度） |
| 时间概览 | 50px 高、左侧固定 **44px 泳道名列**（**输入 / 模型 / 工具**，与 DSH 的 `column.input / column.model / column.tools` 一致；泳道分配 `工具·建议→2 · 助手→1 · 其它→0`）。投影模式与 DSH 相同：**默认 `sequence` 等宽序号轴**（每条记录占一格，与真实时间无关），工具栏「时长」开关切到真实时长（并压缩记录间空闲），再开「实际时间」保留空闲。span 一律按**全量百分比**定位（`--trajectory-span-left/width`，宽度按 DSH 扣掉 `min(width×0.08%, 1px)` 的左右间隙），缩放平移由 `--trajectory-domain-left/width` 的视口层承载并带 `0.18s` 过渡。交互：左键拖选区间（区间外记录降到 20%、两侧 58% 蒙层）· **滚轮以光标为锚点缩放**（`exp(deltaY×0.0015)`，下限 4 格 / 20ms）· 右键拖拽平移 · 右键点按或 Esc 复位 · **点按聚焦最近记录**（选中给双环）· 选中记录自动把视口平移到它。助手记录按真实 TTFT/解码拆成**双色渐变条** |
| 台账表格 | `table-layout: fixed`、行高 30px、`sticky` 表头 30px、事件列 122px；**事件列是类别芯片 + 时刻**（用户朱批 / 助手结构蓝 / 工具金 / 建议结构蓝深 / 错误朱批深）；回合起始行 26px 带**左侧 2px 回合导轨**（结构蓝 22% 混色，出错回合转朱批）、顶部 **2px 回合分隔线**、左上 `8px/10px` 等宽回合芯片，点击可折叠；每行带**步骤标记**；选中行加 `active` 底色 + **3px 选择导轨**；滚动区上下 **10px 渐隐** |
| 检查器 | 右侧 `clamp(320px, 38%, 440px)`、0.5px 左边框；字段网格（序号 / 类型 / 回合 / 步骤 / 时间 / 耗时）+ 内容、工具结果正文与完整 Payload，附复制按钮 |
| 跟随尾部 | 初始与新增事件时停在末尾；用户上滚查看历史后不再打断 |

## Agent 能力：工具 · 动作 · 权限

华安（工作台 Agent）不是「一次性文本生成器」，而是一个**能自己查、能自己改**的执行体。书案侧实现循环与执行，DeepSeek Harness 提供模型能力。

### 1. 只读工具（9 个，书案本地执行）

模型需要事实时先调工具，结果回灌下一步；工具不写数据、不出网：

| 工具 | 作用 |
| --- | --- |
| `library.search` | 按**任意字段**筛选/排序/分组（与图书馆页同一套查询模型），返回命中数、条件、与前 N 本明细 |
| `library.stats` | 总数 / 未读 / 在读 / 读完 / 批注数 / 分类与格式分布 |
| `book.get` · `book.outline` | 单本全字段（含 ISBN、出版年、语言、字数、批注数、正文块数）与目录 |
| `book.content` | **正文分页读取**：`offset/limit` 翻页或 `grep` 检索，返回带块 id 的文本（可供引用与批注定位） |
| `notes.list` · `notes.search` | 批注摘录与笔记的列表 / 关键词检索 |
| `session.recent` | 本会话近期事件（自己说过什么、哪些建议已应用） |
| `ui.state` | 当前页签、视图、选中的书、生效中的查询 |

### 用量与用时

用量分两个来源，各管一段。**每次调用的 token 数就在会话事件里**（`assistant/message.usage`：`inputTokens` 是未缓存输入，与投影缓存的 `last.buckets` 实测完全一致），随 SSE 回流后写进书案的 `assistant.message` 事件；而**上下文分解**（系统 / 工具 / 消息）与**上下文窗口**只存在于 DSH 的投影缓存（`storages/session_projcache/sessions/<sessionId>.json` 的 `record.rows.contextBreakdown` / `contextPressure`），因此桥新增 `GET /api/usage?sessionId=` **按会话 id 精确读**该文件（M3 之前是「按 mtime 猜哪个文件是本次调用」，已删除）。两者在 UI 上合流：上下文五项只并入最后一条助手消息，绝不覆盖事件里更精确的 token 计数。助手底部信息条展示的就是真值——例如一次真实调用：`11,052 tokens`（输入 2,036 · 缓存读 8,960 · 输出 56）、用时 2.1s。

### 2. 结构化动作（12 种，按风险分级）

| 级别 | 动作 |
| --- | --- |
| `read` | `library.query`（给图书馆套查询并切过去）—— **永不自动执行**，必须由你点「应用」 |
| `write` | 书籍 `tag-books` `untag-books` `set-category` `set-categories` `create-category` `set-rating` `set-progress` · 批注 `add-note` `update-note` |
| `destructive` | `delete-note` `delete-books` —— 必须确认，且不可撤销 |

### 3. 意图闸门 · 权限档与撤销

- **意图闸门**：只有在用户下达了指向具体对象的明确指令（「帮我把…整理成…」「给…加上…标签」）时才产出动作；提问、查询、评价、闲聊、征询（能不能 / 要不要 / 你觉得）以及模型自己觉得「顺手整理一下更好」的情况一律不给动作，只回话或先反问。桥的 prompt 与离线示例驱动都实现了这道闸门。
- **没有「自动打开书」这一类动作**：`open-book` / `open-note` 已从动作集中移除，导航绝不会由 Agent 触发（点书籍实体是在右侧开属性栏，不跳页）。

- **默认逐条确认**：华安产出建议后等你点「应用」；设置页可切到「自动应用」（此时 `read` + `write` 直接生效并给出「撤销这一批」，执行器同时算出反向动作写入事件流 `batch.applied` / `batch.undone`）。
- **删除类始终确认**：卡片带「需确认」标记，只有点「应用」才执行。
- 设置页（或对话头部 ⚙ / 盾牌图标）可切换权限档、勾选自动应用范围、限制单轮自动应用条数；**界面跳转类（`library.query`）在任何档位下都不自动执行**。

### 4. 上下文（A 层放开）

**没有「每轮拼给模型的巨型快照」**：只发用户消息（`POST /api/prompt {sessionId, prompt}`），需要事实时由模型自己调工具现取。事实源在书案侧（append-only 事件流），**会话与工具调用的权威在 DSH**：一轮只提交一次，多步由 DSH 自己的 agent-loop 走，事件经 SSE 回流映射成书案事件。桥侧协议见 `server/dsh-bridge.mjs`：

| 通道 | 方向 | 用途 |
| --- | --- | --- |
| `POST /api/prompt` | 浏览器 → 桥 | 提交一轮（`sessionId` 即书案会话 id，同一个 id 续在同一 agent 上） |
| `GET /api/stream`（SSE） | 桥 → 浏览器 | 工具调用请求 + 会话事件 + 会话状态 |
| `POST /api/tool-result` | 浏览器 → 桥 | 工具执行回执 |
| `POST /tool-call` | MCP 子进程 → 桥 | 模型要调工具（桥再转给浏览器） |
| `GET /api/usage` | 浏览器 → 桥 | 按 sessionId 读用量与上下文分解 |

工具经 `server/shuan-mcp.mjs`（手写 MCP stdio 服务器）暴露为 `mcp__shuan__*`，因此模型是**原生调用**工具、而不是读 prompt 里的约定再回一段 JSON。写动作是唯一的例外：模型只能通过 `propose_actions` **提交建议**，落地仍由书案的信任档决定。

## 接入 DeepSeek Harness 作为工作台 Agent

实现一个 `AgentExtension` 并调用 `registerAgent()` 即可，DSH 与本地脚本插件在契约上是同一件事：

```ts
import { registerAgent, type AgentExtension } from '@/core/registry'

const dshAgent: AgentExtension = {
  id: 'deepseek-harness-agent',
  name: 'DeepSeek Harness Agent',
  mount(hostEl, host) {
    // 方式 A：iframe + postMessage 桥接（推荐，隔离干净）
    const iframe = document.createElement('iframe')
    iframe.src = 'http://localhost:8788'          // dsh web 地址
    iframe.style.cssText = 'width:100%;height:100%;border:0'
    hostEl.appendChild(iframe)

    // 通过 postMessage 向 DSH 暴露宿主能力：
    //   { type: 'shuan:context', document, selection, annotations }
    // 接收 DSH 回传动作：
    //   { type: 'shuan:action', action: AgentAction } → host.dispatch(action)

    return () => iframe.remove()
  },
}

registerAgent(dshAgent)
```

DSH 侧对应动作示例（经 `window.__DSH_BOOT__` / 插件在 Web UI 内响应）：

```ts
// 读取当前文档
window.postMessage({ type: 'shuan:context', host: 'workbench' }, '*')

// 让工作台跳转到某条批注
window.postMessage(
  { type: 'shuan:action', action: { type: 'jump-annotation', annotationId: 'ann-…' } },
  '*',
)
```

> 说明：`AgentExtension` / `AgentHost` 契约保留在 `src/platform/contracts.ts`，`registerAgent()` 也在注册表里；阅读页目前的 Agent 面板实现已删除，需要时按上面的契约另写一个面板即可。

## 图书馆（书籍管理）

`#/library` 是书籍管理页，采用三列布局：

- **工具栏（通用化查询）**：搜索 + 筛选 + 排序 + 分组，全部由字段注册表驱动；四种视图切换 —— 表格、列表、卡片、**3D 书架**（three.js，按需懒加载）；导入；
- **列表视图**：书库主体内容，行内可选中 / 打开；
- **右侧属性栏**：只在应用壳层挂载一份，外观与对话中的信息栏一致；点击对话书籍引用或图书馆书籍，都更新同一栏。单本可编辑标签 / 分类 / 评分，多选保留批量操作。关闭只收起信息栏，保留列表选择；再次点击书籍可重新打开。

书籍支持**导入 EPUB / PDF**（`src/modules/library/importers/`），并支持**标签**、**阅读进度**、**多选批量**（加标签 / 移分类 / 删除）。数据按身份持久化（本地/游客 IndexedDB，Web 主人服务端 SQLite；包含封面、正文及新导入的原文件），并提供**备份导出 / 恢复 / 合并**。

## 书库查询：筛选 / 排序 / 分组（通用化）

筛选、排序、分组共用一份字段注册表 `src/modules/library/fields.ts` —— 新增字段只需在这里加一条，三处控件与备份校验自动可用，查询实现（`src/modules/library/query.ts`）与具体字段解耦。

**可用字段（17 个）**：书名 · 作者 · 出版社 · 分类 · 格式 · 标签 · 阅读进度 · 评分 · 出版年 · 语言 · ISBN · 文件大小 · 入库时间 · 最近阅读 · 批注数 · 正文字数 · 有正文。

| 能力 | 规则 |
| --- | --- |
| **筛选** | 多条件；条件关系可切「满足全部（AND）/ 满足任一（OR）」；值控件按字段类型自动切换：文本输入、枚举下拉、多选 chips（标签 / 格式…）、数字、日期、区间（介于）、布尔（是 / 否 / 为空 / 不为空）；没填完的条件不参与过滤，列表不会闪空 |
| **排序** | 多关键字，按顺序依次比较（靠前优先级高），每项独立升降序，可上移 / 下移 / 移除；空值恒排在最后；枚举字段按展示名排序（分类名、EPUB / PDF / 文本） |
| **分组** | 单选，可选任意可分组字段；多值字段（标签）一本书可落入多组；日期按「年-月」聚合、阅读进度按 未读 / 在读 / 读完 分桶；空值归入「未设置」 |
| **活动条件条** | 工具栏下方实时显示生效条件（如「标签 含任一项 哲学 且 阅读进度 > 0%」），点 × 即移除单条，右侧「清除全部」一键复位 |
| **快捷筛选** | 全部书籍 / 最近阅读 / 未读 / 在读 / 读完 —— 本质是预置好的筛选条件，不再是特殊分支 |

查询条件随书库一起持久化到对应存储与备份文件；读取旧备份（`sortKey` / `sortDir` / `smartCategory` / `categoryFilter` / `formatFilter` / `tagFilter` / `themeFilter`）时自动迁移成新模型。

### 浏览状态默认记住（不做「每次进去都刷新」）

图书馆的**筛选 / 分组 / 排序 / 视图 / 搜索词**，以及 **3D 书架的视角**，都是**离开时的样子**：

| 存储键 | 内容 | 说明 |
| --- | --- | --- |
| `library` | 书籍 + 分类 + 批注（大快照） | 含正文与封面 data URL，体量大、写得少 |
| `library:prefs` | `filters / filterJoin / sort / groupBy / view / search` | **单独的小键**，写得勤；启动时**覆盖**快照里的同名查询字段 |
| `library:shelf` | 3D 书架的 `{theta, phi, radius}` | 拖拽 / 滚轮视角变化后 400ms 落盘，进来即复原 |
| `shuan-db` 同库另有 `sessions` | 会话与事件流 | 见上文「会话按需创建」 |

分成两个键是刻意的：大快照可能因配额写失败（或随书籍变多而变慢），**偏好不该跟着一起丢**——所以偏好走独立的小键，即使 `library` 大键整个丢失，进来依旧是上次的筛选与视图（已用删除大键的方式验证）。写入失败时页面不再静默：图书馆标题栏出现「未保存」角标，提示导出备份。

另外，`vite.config.ts` 为 dev / preview 都固定了端口并开启 `strictPort`：IndexedDB 与 localStorage 按 origin 隔离，**端口一漂移就等于换了一个空书库**（书籍、筛选偏好全都「像被刷新了」）。端口占用时宁可启动失败，也不静默换端口。

## 统一内容模型

`WorkbenchDocument` 由元信息 + 正文块（`Block`）组成，块类型包括 `heading` / `paragraph` / `quote` / `list` / `figure`。阅读器只认块结构，因此同一个文档模型可同时存在多种阅读视图。

```ts
interface WorkbenchDocument {
  id: string
  title: string
  kind: 'paper' | 'article' | 'book' | string
  blocks: Block[]
  outline: OutlineItem[]
  references?: { id: string; label: string; text: string }[]
  // ...
}
```

示例内容见 `src/modules/library/seed/documents.ts`（论文 / 文章 / 书章三篇，均为自创文本）。

## EPUB 导入的验收方式

EPUB 的排版千奇百怪（同一份规范，实际是 calibre / epub-gen / 各家出版社各写一套），
所以导入器不是「写完就算」，而是有一组拿真实书当素材跑出来的验收脚本：

```bash
# 1) 导入器本身的验收：在真实 Chromium DOM 里跑 src/modules/library/importers/epub.ts，
#    以「书自己声明的 nav / ncx 目录」和「正文实际引用的图片字节」为基准对账。
node scripts/epub-verify.mjs book1.epub book2.epub
EPUB_LIST=corpus.txt EPUB_JSON=out.json node scripts/epub-verify.mjs   # 批量（每行一个路径）

# 2) 端到端验收：起 dev server 后，真实导入 → 打开阅读页 → 点目录跳转 / 目录高亮跟随 / 插图能否解码。
node scripts/epub-e2e.mjs http://localhost:5173/ book1.epub book2.epub
```

`src/modules/library/importers/epub.ts` 里几条踩过的坑（都有对应验收项）：

| 现象 | 原因 |
| --- | --- |
| 目录只有「一章一条」、没有层级 | 旧实现按 spine 拼目录，没用书里的 nav / ncx |
| 部分书整本没有插图 | `<img>` 被包在 `<p>` / `<span>` / `<blockquote>` 里，被当成段落文本丢掉 |
| 图片元素有、但显示不出来 | manifest 不写 `media-type`、href 结尾是「.」时按扩展名认不出图 |
| 目录点不动 | 目录 `#fragment` 要落到具体小节，块 id 与锚点必须同一套命名 |
| 长书目录面板全是灰的 | 面板与正文同一次提交渲染，面板自测 DOM 会读到空正文（要等布局完成再校正） |

导入结果是「导入时算好写进本地库」的，所以**已经导入过的书需要重新导入一次**才会拿到新目录与插图。

## 系统架构可视化页

访问 `#/architecture`（或设置页「开发者 → 查看系统架构」）进入一个**独立的架构页**，把当前系统画成可交互的分层图：

- **七个分层**（共 54 个节点）：应用层（右主区单页路由 + 阅读宿主）→ 对话与轨迹层（对话主区 / 书籍实体 / 上下文占用环 / 命令面板 / 宽度把手 / Markdown / 轨迹 / 会话事件流 / DSH 表面令牌）→ 插件层 → 扩展点层（含规划中的 Tool / Skill 注册表）→ **华安运行时层**（本地循环（仅示例驱动）/ 只读工具集 / 动作执行器 / 信任档 / 界面状态与工具环境 / MCP 工具服务器 / 常驻会话运行时 / 会话事件映射 / 用量与上下文读数 / 本地桥 / 桥链路宿主 / 桌面宿主 / iCloud 传输 / DSH 共 14 个节点）→ 内核层（含书库字段注册表与查询引擎）→ 数据层；连接线上标注路由、`register*` API、事件流与桥协议；
- **数据流** 展示六条链路：对话执行流（工具循环 + 信任档 + 撤销）、用量与计时流、阅读流、书库查询流、持久化与备份流、Mac 多设备同步流；
- 点击任意节点，右侧检查器显示其文件路径、版本、契约与职责；
- 顶部统计条：阅读器 / 面板 / Agent / 命令**实时读取注册表**，只读工具数与动作数（含需确认数量）读取源码常量。

页面为哈希路由的独立视图，与工作台共享同一状态（切换页面不丢失会话与阅读进度）。

## 技术栈

- React 18 + TypeScript 5 + Vite 5
- shadcn/ui（Tailwind v4）— ⌘K 命令面板 / Dialog / Select / Popover / Button / Checkbox / Sonner 通知
- idb（IndexedDB）— 书库快照与会话事件流的持久化
- three.js（3D 书架）+ fflate（EPUB 解包）+ PDF.js（文字型 PDF 抽取，按需加载）
- 无 UI 框架依赖；样式用设计令牌（CSS 自定义属性）+ CSS Modules + Tailwind 工具类
- 界面字体：Sora / Source Serif 4 / IBM Plex Mono / Noto Serif SC（经 Google Fonts，离线自动回退）；阅读正文使用应用自托管的思源黑体 / 思源宋体 / 霞鹜文楷屏幕版或系统字体。

## 项目结构

```
src/
  app/          装配层：路由组合（App.tsx）· 左栏壳层（AgentShell）· 独立页 · 插件引导 · 系统架构可视化页
  modules/      业务模块：一个模块一个端口（index.ts），跨模块只能走端口
    library/    书库：Book / Category · 字段注册表 · 查询引擎 · 四视图 · 属性栏 · 导入器 · 备份 · 种子
    reading/    阅读：阅读页 · 阅读器宿主与按 kind 分发的阅读器 · 英译中双语对照（translate/）· 目录 / 引用面板 · 命令面板 · 状态栏
    notes/      笔记（预留）：只放 Annotation 类型 + NotesPort 契约 + 批注面板，实现暂由 library 代管
    chat/       对话：会话与 append-only 事件流 · 对话主区（三视图 Tab）· 轨迹 · 书籍实体与 @ 提及 · 桥链路宿主
    agent/      华安：只读工具 · 动作执行器 · 信任档 · 界面状态与工具环境 · 驱动 · 内置技能
  platform/     平台层：注册表、扩展契约、UI 原语、通用 KV、主题、路由、面板宿主契约
    ui/         shadcn 原语（复制式，可改）
    storage/kv.ts  通用键值存储（不认识任何业务类型）
  styles/       设计令牌（tokens.css · dsh-surface.css · shadcn.css）+ 基础样式
  main.tsx      启动（bootPlugins + bootImporters + 渲染）

server/         本地运行时（Node 进程，不参与前端构建）
  dsh-bridge.mjs    本地桥：HTTP + SSE，前端只认它一个入口
  dsh-runtime.mjs   常驻会话运行时（dsh --profile sdk）
  shuan-mcp.mjs     MCP 工具服务器：模型侧的工具与动作契约
  shuan.patch.yml   dsh 覆盖层：人格 / 关掉原生工具行 / 挂上 MCP 服务器

scripts/        守卫与验收脚本
  check-boundaries.mjs  模块边界与文档守卫（R1–R12，挂进 npm run build）
  nav-verify.mjs        路由与 hook 冒烟（需要 dev server）
  bridge-verify.mjs     桥 / 常驻会话 / MCP 链路验收（零额度）
  epub-verify.mjs       EPUB 导入器验收
```

## 接入真实 DeepSeek Harness

项目已将 DSH `0.1.2-rc.1` 及其 DeepSeek 组件的原始发布代码提交到 [`vendor/dsh`](vendor/dsh/README.md)，克隆仓库即包含程序。`npm ci` 从这些本地文件安装 DSH，通用第三方依赖仍通过 npm 安装；不需要预装或另行下载 DSH，不扫描个人 npx 缓存。`npm start` 同时启动前端和本地桥；如已单独启动前端，可只运行桥：

```bash
npm run agent                     # 启动本地桥：http://127.0.0.1:8790（含 --watch：改桥代码自动重启）
```

浏览器侧：打开 `#/`（对话页）→ 头部驱动芯片在桥就绪后会自动切到 **DeepSeek Harness**（也可手动点芯片切换 / 重试）。此后华安会：先调只读工具查书库 → 给出结论 → 产出结构化动作；写动作按权限档执行（默认逐条确认，可切到自动应用；删除类始终需确认），执行结果回到对话里并带「撤销这一批」。

**独立运行（推荐）**：书案自带一套与全局 `~/.dsh` 解耦的 DSH 运行时——管家面板右上「⚙」可配置独立的 **DSH 运行目录**（默认 `./agent/dsh-home`）、**模型**与**独立 API Key**（Key 只写入该目录 `_shuan.json`，权限 0600，不存浏览器、不回传）。桥以 `DEEPSEEK_API_KEY` 注入子进程，首次调用会自动在独立目录内就绪 **sdk profile**（常驻会话；`server/shuan.patch.yml` 覆盖层关掉原生工具行、挂上书案的 MCP 服务器）。

会话的**工作目录**与运行目录是两回事，默认在家目录的 `.shuan/workspaces/` 下，以项目真实路径的摘要作为子目录名（不同项目互相隔离）：DSH 会「从项目根目录到工作目录」逐层找 `AGENTS.md` 注入上下文，工作目录若落在本仓库内，每一轮读书对话都会收到一份《书案 · 开发规范》——白烧上下文，而且它会作为消息混进对话与轨迹。

旧版共享工作目录的数据不会搬动或删除；需要沿用旧目录时可显式设置 `SHUAN_DSH_WORKSPACE`。更换工作目录会改变 DSH 日志分组，书案浏览器中的历史保留。默认 SDK profile 从本地已安装组件初始化，不额外下载 DSH；模型调用仍需要网络和 API Key。

维护内置发行包时，运行 `npm run verify:vendor`：脚本使用全新目录和空缓存，并禁用 DeepSeek 包的下载地址，验证安装及真实 SDK/MCP 启动。`npm run check` 会校验内置文件、许可证清单和锁文件中的本地来源。

环境变量（可选；相对路径均以项目根目录为基准）：

- `SHUAN_DSH_BIN`：dsh 的 `bin.js` 路径（默认使用项目依赖；显式覆盖仅供调试，不会回退全局缓存）
- `SHUAN_DSH_HOME`：独立 DSH 运行目录（默认 `<项目>/agent/dsh-home`；`agent/` 已在 .gitignore）
- `SHUAN_DSH_WORKSPACE`：会话工作目录（默认按项目隔离在家目录 `.shuan/workspaces/` 下；**故意放在仓库外**，理由见上一段）
- `SHUAN_DEEPSEEK_API_KEY`：书案专用环境变量（不持久化；优先使用配置的独立 Key）。不再读取终端的通用 `DEEPSEEK_API_KEY`，避免借用个人凭据
- `SHUAN_DSH_STUB=1`：不调模型，用内置示例响应联调书案侧
- 浏览器侧可用 `localStorage['shuan.dshUrl']` 覆盖桥地址

界面不额外绘制焦点提示框；Tab、键盘操作与弹窗关闭后的焦点恢复保持可用。

# 书案 · 开发规范

> 这份文件是**给在本仓库写代码的 Agent 的指令**（人类读 README 与 `docs/产品演进与现状.md` 更合适）。
> 它会被每个任务自动加载，所以只放「必须遵守 + 去哪看」，**不复制详情**——详情在别处，重复必然漂移。
>
> 维护约定：规范变了同轮改这里；**能机器检查的规则一律进 `scripts/check-boundaries.mjs`**，不要只写在文档里。

---

## 0. 这是什么

中文优先的**阅读工作台**：书库管理 + 阅读 + 以 Agent 为主入口的操作方式。

三条世界观（决定很多取舍）：

1. **事实源在书案侧**：会话是 append-only 事件流（本地/游客 IndexedDB，Web 主人 SQLite）。DeepSeek Harness 只作执行引擎。
2. **内核极小 + 契约注册**：跨模块只走端口；能力外置（面板 / 阅读器 / 命令 / 导入器 / 工具）。
3. **Agent 能自己查、能自己改，但没有明确意图就不动手**；导航绝不由 Agent 触发。

细节：`README.md`（说明书）· `docs/产品演进与现状.md`（为什么长成这样 + 决策记录）· `docs/DSH接入迁移计划.md`（运行时接入的施工图与遗留）。

---

## 1. 交付前必跑

| 改了什么 | 跑什么 |
| --- | --- |
| 任何改动 | `npm run check`（模块边界 R1–R12）· `npm run build`（含 check + tsc） |
| Electron / 桌面存储 / 同步 | `npm run verify:desktop`（自行起隔离窗口与桥）· `npm run verify:sync`（双副本 SQLite + Swift 编译）；Apple 容器/profile 配置后另做真实双 Mac 验收 |
| 前端路由 / hook / 组件 | `npm run verify:nav`（脚本自行起服务） |
| 阅读器双语翻译 | `npm run verify:translate`（纯函数 + 假 fetch，不连 Google）· 浏览器侧在 `verify:nav` 的双语回归里（端点用脚本桩掉） |
| Web 登录 / 权限 / 存储 / 额度 | `npm run verify:web`（自行启动服务和浏览器）· `npm run verify:web:runtime`（真实隔离 DSH、假 Key） |
| 内置 DSH 发布包 / 安装来源 | `npm run verify:vendor`（空目录、空缓存、禁用 DeepSeek 下载，自行安装并启动桥验证） |
| 启动 / DSH 安装与隔离 | `npm run verify:runtime`（自行启动服务，验证路径隔离、端口冲突与退出） |
| 桥 / 常驻会话 / MCP / 覆盖层 | `npm run verify:bridge`（零额度：临时 DSH_HOME + 假 Key，自己起桥） |
| 会话事件映射（DSH 事件形状） | `npm run verify:events`（纯函数，不需要起服务） |
| 导入器（EPUB / PDF） | `npm run verify:epub`（自启排版语义验收，另可传入 EPUB 文件） |
| PDF 正文转换 / 阅读版 / 原版 | `npm run verify:pdf`（自启服务与隔离浏览器，验证抽取、缓存、原页映射与回退）；Web 发布还跑 `verify:web` |
| 整体启动 | `npm start`（同时管理前端与桥，任一退出会停止另一服务） |
| 改完想手工试 | `npm run agent`（含 `--watch`，改桥代码自动重启）+ `npm run dev` |

两条硬要求：

- **`verify:*` 必须"自己起服务"**（唯一例外是纯函数的 `verify:events`，它压根不连服务），不许改用「我先手工把环境设好再跑」的方式验证。真实事故：MCP 脚本路径曾从 `process.env` 读空串，因为手工设过变量而一路绿灯，最后表现为 `initialize 超时（30000ms）`。
- **不许绕过失败**：`check` 报违规就改代码或（确实需要时）在脚本里显式登记例外并写理由，不要放宽规则。

---

## 2. 硬边界（违反即 bug）

模块边界由 `npm run check` 强制（R1–R12），这里只列结论：

- 跨模块只能 `import '@/modules/<name>'`，不许深入内部文件；`src/platform/**` 不得依赖业务模块；依赖边只在白名单里；模块间不得成环。
- **能力元数据单一事实源**：动作 12 种、只读工具 9 个的 TS 侧与 MCP 侧必须一一对应（R6/R9）。
  → 加工具要同时改 `src/modules/agent/tools.ts`（执行体）与 `server/shuan-mcp.mjs`（模型侧 schema）；加动作要同时改 `src/modules/agent/types.ts`、`apply.ts` 与 MCP 的 `ACTION_DOC`。
- **书案是事实源，DSH 是执行引擎**：不把会话真相搬到 DSH；DSH 侧只放执行需要的东西。
- **桌面权限隔离（R12）**：页面保持 sandbox/contextIsolation，关闭 nodeIntegration；preload 只暴露明确数据接口，IPC 验证主窗口与主 frame。回环入口与桌面桥使用本进程专用凭据。远端历史只合并数据，不重新执行 Agent 动作；Apple 账号变化暂停同步，不自动上传旧数据到新账号。
- **导航绝不由 Agent 触发**：`open-book` / `open-note` 这类动作不存在；`library.query` 属导航类，**任何信任档下都必须确认**（判据见 §3）。
- **写动作必须经信任档**：模型只能"提交建议"（`propose_actions`），落不落地由书案的信任档决定；删除类始终确认。
- **意图闸门**：只有用户下达了指向具体对象的明确指令才允许产出动作；提问、查询、闲聊、征询（能不能/要不要）一律不给动作。闸门写在 persona（`server/shuan.patch.yml`）与 `propose_actions` 的工具说明（`server/shuan-mcp.mjs`）里，两处都要维护。

---

## 3. 交互规范

| 规则 | 判据（违反时能看到什么） |
| --- | --- |
| 破坏性操作（删除 / 覆盖）一律用 `ConfirmDialog`（`src/platform/ui/confirm-dialog.tsx`） | 代码里出现 `window.confirm` / `alert` |
| 默认焦点落在「取消」 | 对话框打开后回车直接执行了破坏性操作 |
| 确认键用动词（删除 / 恢复），不用"确定" | 文案是"确定 / 取消" |
| 删除与覆盖用朱批色（`variant="destructive"`） | 破坏性确认键与普通按钮同色 |
| 文案口径：标题写"删什么"，说明写"后果 + 不可撤销" | 标题写"确认操作？"这类废话 |
| 运行中 / 待处理状态用 DSH 同源动效（脉冲点、扫光），不另造一套 | 同一语义出现两种动画 |
| 界面跳转只由用户点击触发 | Agent 产出建议后界面自己动了 |

---

## 4. 设计规范

- **配色用书案令牌，效果对齐 DSH**：对话区 / 轨迹区挂 `.dsh-surface`，用 `--cv-*`（`src/styles/dsh-surface.css`）。
- **只用令牌，不写魔法数字**：间距 `--sp-*`、字号 `--text-*`、圆角 `--r-*`（`src/styles/tokens.css`）。
- **shadcn 原语放 `src/platform/ui/`**，其语义令牌是 `--sh-*`，映射表在 `src/styles/shadcn.css`（`@theme inline`）。要用 `bg-background`/`text-muted-foreground` 这类类名前先确认它已在映射表里（`Tooltip` 的历史问题就出在自己引了未映射的类）。
- **样式一律 CSS Modules**（`*.module.css` 同目录），全局类只留给跨模块共享的表面令牌。
- **跨模块共享的动效必须走令牌**：CSS Modules 会把模块里 `animation:` 的名字**改写成文件内哈希名**，哪怕该模块里没有同名 `@keyframes` —— 直接写全局动效名会指向不存在的 keyframes，动画静默失效且构建不报错。keyframes 与 `--anim-*` 都放 `src/styles/base.css`，模块里写 `animation: var(--anim-*)`（R11 会拦住写错的）。
- **常量实时读，不写死数字**：页签计数、规则条数、工具数都由数据派生（`{MODULE_RULES.length}` 这种写法），避免"改了数据忘了改文案"。
- 中文文案，语气简洁具体；注释写**为什么**，文件头沿用现有 banner 风格。

---

## 5. 迭代后必须同步（同轮做完）

1. **功能 / 边界 / 定位变化** → 同轮更新 `src/app/architecture/data.ts`：节点（`*Nodes`）、数据流（`flows`）、规则（`MODULE_RULES`）。
2. **增删节点 / 技术栈条目 / 链路 / 规则** → 同步 `README.md` 的"七个分层"与 `docs/产品演进与现状.md` 第 4/6 节里的**数字**。数字声明清单就在 `scripts/check-boundaries.mjs` 的 `DECLARED` 表（R10 会拦；句子被重写导致正则失配也会报出来，照着更新那张表，别删守卫）。
3. **决策与代价** → 追加到 `docs/产品演进与现状.md` 第 2 节时间线（那份文档自己是这么约定的）。
4. **运行 / 接入方式变化** → 更新 README 的对应段落与 `docs/DSH接入迁移计划.md` 的"偏差 / 遗留"。
5. **DSH 内置发布包的文件校验、许可证与本地依赖来源由 R8 同步检查；不得只更新入口而遗漏组件。文档里引用的路径与命令必须真实存在**（R8 会拦）。`docs/产品演进与现状.md` 第 2 节时间线**整段豁免**：那里写的是当时的路径，改成今天的反而是篡改病历。

---

## 6. Agent 自检清单（这些坑都真实踩过）

- **不要把测试环境手工搭好**：验证脚本要自己起桥 / 起服务。手工补上环境变量会把"生产路径缺了这一步"掩盖掉。
- **hook 不得写在早退分支之后**：`tsc` / `check` / `build` 全绿也照样白屏（React 报 `Rendered fewer hooks than expected`），只有 `verify:nav` 抓得到。
- **前后端契约带版本**：桥的 `/health` 报 `api`，前端比对 `REQUIRED_BRIDGE_API`；旧进程要给可操作提示（"请重启 npm run agent"），而不是莫名 404 或静默失败。
- **"看起来是契约"的死字段要清**：`ToolSpec.params`/`example`、`ContextExtra.transcript` 这类算了没人读的字段，比没有更危险（后人会以为它生效）。
- **改协议 / 加路由时想一遍失败态**：超时要带上子进程 stderr 这类诊断信息（`initialize 超时` 那次就是因为看不到子进程日志才绕远）。
- **GUI 验收不靠肉眼**：能断言的就写脚本（`verify:nav` 用独立浏览器上下文，不碰用户数据）。
- 改完跑 §1 的命令，别只跑 `build`。

---

## 7. 文件地图（改什么动哪里）

| 关注点 | 位置 |
| --- | --- |
| 会话与事件流（事实源） | `src/modules/chat/session/{store.tsx,types.ts,dsh-events.ts}` |
| 对话主区（三 Tab、芯片、输入框） | `src/modules/chat/ConversationPane.tsx` · `BookRef.tsx` · `Markdown.tsx` |
| 桥链路宿主（连接 + 工具处理，App 层常驻） | `src/modules/chat/BridgeHost.tsx` · `bridge-state.ts` |
| 轨迹时间轴 | `src/modules/chat/Trajectory.tsx` |
| Web 身份 / 网关 / 持久化 / 运行隔离 | `server/web-{server,store,runtimes}.mjs` · `src/platform/access.ts` · `src/app/AccessGate.tsx` |
| 本地桥（HTTP + SSE） | `server/dsh-bridge.mjs` |
| 常驻会话运行时（`dsh --profile sdk`） | `server/dsh-runtime.mjs` |
| MCP 工具服务器（模型侧工具契约） | `server/shuan-mcp.mjs` |
| dsh 覆盖层（人格 / 关原生工具 / 挂 MCP） | `server/shuan.patch.yml` |
| 只读工具 / 动作执行器 / 信任档 | `src/modules/agent/{tools,apply,trust,types}.ts` |
| 界面状态与工具环境 | `src/modules/agent/context.ts` |
| 书库（实体 / 字段注册表 / 查询 / 视图） | `src/modules/library/**` |
| 阅读排版 / 字体与双语翻译（缓存 / 译文渲染 / 位置恢复） | `src/modules/reading/translate/**` · `src/modules/reading/reader/{ReaderView,TypographyPanel}.tsx` · `public/fonts/README.md` |
| 架构页（地形图，改功能同轮更新） | `src/app/architecture/data.ts` · `ArchitecturePage.tsx` |
| 壳层与左栏 | `src/app/AgentShell.tsx` · `src/styles/` |
| 规则守卫 | `scripts/check-boundaries.mjs` |
| 验收脚本 | `scripts/{event-map-verify,bridge-verify,nav-verify,epub-verify,translate-verify}.mjs` |
| 规范自身（改约定就改这三份） | `AGENTS.md` · `README.md` · `docs/产品演进与现状.md` |
| Electron 生命周期 / 本机存储 / 同步 | `desktop/{main.cjs,preload.cjs,runtime.mjs,store.mjs,replica.mjs,sync.mjs}` · `desktop/native/CloudSync.swift` · `docs/Mac与iCloud配置.md` |

---

**一条总则**：能在脚本里表达的规则就写进脚本；只能靠判断的写成"判据 + 反例"；只是口径与原因的，给指针别复制。

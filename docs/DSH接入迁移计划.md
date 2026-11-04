# 书案 · DSH 接入迁移计划

> 这份文档回答的是 **「接下来怎么把执行引擎接对」**：现在书案用「每条用户消息 spawn 6 次 `dsh --profile headless` + 让模型输出假 `toolCalls` JSON」的方式驱动 DeepSeek Harness；本文把替换方案拆成两个可独立验收的阶段，并给出逐文件改动清单、验收标准、已知限制与回滚路径。
>
> 与另两份文档的分工：[`README.md`](../README.md) 是说明书（现状功能），[`产品演进与现状.md`](./产品演进与现状.md) 是病历＋决策记录（为什么长成现在这样），**本文是施工图**（接下来的改动）。
>
> 维护约定：阶段完成后把对应小节的「验收」勾掉，并同步更新 `src/app/architecture/data.ts` 的运行时层描述。

---

## 0. 决策摘要

| #      | 决策        | 结论                                                                                               |
| ------ | --------- | ------------------------------------------------------------------------------------------------ |
| **D1** | 桥怎么连 DSH  | **桥内自写 ND-JSON 协议层（新增依赖 0）**；官方客户端 `@deepseek-ai/dsh-sdk-client` 作为备选，见 §4.1                     |
| **D2** | 做哪件事先     | **先 MCP（Phase 1），后常驻会话（Phase 2）**。顺序与直觉相反，理由见 §4.2                                               |
| **D3** | 会话事实源     | **DSH 的 jsonl 是会话权威；书案 IndexedDB 事件流降级为「UI 投影 + 本地副作用日志」**，见 §4.3                                |
| **D4** | 浏览器 ↔ 桥   | **SSE 下行（`GET /api/stream`）+ 普通 POST 上行**，不引入 WebSocket 依赖，见 §4.4                                |
| **D5** | sessionId | 直接复用书案会话 id（`s-<ts>-<rand>`），一桥一 workspace、一进程多会话，见 §4.5                                         |
| **D6** | 工具边界      | 通过 profile patch **关掉全部原生工具行**，只留 MCP 暴露的 9 个只读工具，见 §4.6                                         |
| **D7** | 净删除       | `buildTask` 巨型 prompt、`extractJson`/`normalize`、外部 6 步循环、`buildContext`、按 mtime 猜文件的 `readUsage` |

**一句话**：Phase 1 让模型**真会调工具**（并顺手干掉外部 6 步循环与假 JSON 协议），Phase 2 让会话**真有记忆**（常驻进程，一轮用户消息只提交一次）。

---

## 1. 现状 vs 目标

| 维度           | 现在                                             | Phase 1 后                | Phase 2 后                          |
| ------------ | ---------------------------------------------- | ------------------------ | ---------------------------------- |
| 每轮 DSH 进程数   | 6（每步一个）                                        | 1                        | 1（常驻，整场只启一次）                       |
| 每轮会话         | 6 个独立新会话                                       | 1 个新会话                   | 同 sessionId 持续追加                   |
| 工具调用         | prompt 里写工具清单 → 模型输出 JSON → 浏览器执行 → 文本回灌       | 模型原生调用 MCP 工具，DSH 内部循环执行 | 同左                                 |
| 多步循环         | 书案 `loop.ts` 外部 while                          | DSH 内部（`MAX_STEPS` 失效）   | DSH 内部                             |
| 多轮记忆         | **无**（每步新会话，且 transcript 段实际没进 prompt）         | 无（每轮新会话）                 | **有**（同 agent 续接）                  |
| 用量数据         | 桥按 mtime 猜 projcache 文件                        | 同左                       | 来自 `assistant/message.usage`（去掉猜测） |
| 工具区 token 开销 | \~7k（DSH 原生工具 schema，模型用不上）                    | \~0（原生工具行全关）             | \~0                                |
| 系统人格         | 被 headless patch 覆盖成 "You are a coding agent…" | 书案自己的读书管家 persona        | 同左                                 |

> 数据来源：本机 `agent/dsh-home/storages/session_projcache/sessions/*.json` 中一次真实调用的 `contextBreakdown = {systemTokens:1136, toolsTokens:6963, messageTokens:2329}`。

---

## 2. 已核实的事实（写代码前的事实基线）

所有结论来自实际读取已安装的 `@deepseek-ai/dsh@0.1.2-rc.1`（npx 缓存树）与其 \~180 个兄弟包，路径前缀省略为 `@deepseek-ai/`。

| 事实                                                                                                                                                                                                                                                                        | 出处                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `dsh --profile headless` 是严格一次性的：唯一参数 `[task...]`，session id 硬编码 `session-${randomUUID()}`，只调一次 `agent.followup` 后退出                                                                                                                                                      | `dsh-headless/lib/startup.js:20-25`、`dsh-headless/lib/index.js:134,151`                                 |
| `dsh --profile sdk` = 常驻 stdio JSON-RPC（ND-JSON），README 称 "serve one SDK runtime until its client disconnects"                                                                                                                                                            | `dsh/README.zh.md`、`dsh-sdk-app/lib/index.js`                                                           |
| 协议方法只有 3 个：`initialize` / `session/prompt` / `shutdown`；通知 4 个：`session.event` / `session.status` / `subagent.started` / `subagent.finished`                                                                                                                              | `dsh-sdk-protocol/lib/types/types.d.ts:97-117`                                                          |
| `initialize` 参数 `{cwd, provider, model, reasoningEffort?, maxTokens?}`                                                                                                                                                                                                    | 同上 `:14-25`                                                                                             |
| `session/prompt` 参数 `{sessionId, contentBlocks}`；**未知 sessionId 懒创建** agent+session；返回仅 `{messageId}` 入队回执                                                                                                                                                                | 同上 `:35-55`；`dsh-sdk-jsonrpc-server/lib/index.js:203-231`                                               |
| `session.event` 推送**每一条**落库事件（含真实工具调用与结果）                                                                                                                                                                                                                                 | `dsh-sdk-protocol/lib/types/types.d.ts:59-64`                                                           |
| `session.status` 推送 `{sessionId, status:'idle'\|'running'}`                                                                                                                                                                                                               | 同上 `:66-71`                                                                                             |
| 事件字段：`tool/call = {turn, step, callId, name, arguments}`（`arguments` 是**未解析的原始 JSON 字符串**）；`tool/result = {turn, step, message, error?, meta?}`；`assistant/message = {turn, step, message, usage?, interrupted?}`                                                         | `dsh-session/lib/types/types.d.ts:291-330`                                                              |
| 另有 `turn/start`、`turn/end = {turn, reason}`、`step/start`、`assistant/chunk`（token 级）                                                                                                                                                                                       | 同上 `:242-280`                                                                                           |
| 文本 content block = `{type:'text', text}`                                                                                                                                                                                                                                  | `dsh-llm/lib/types/types.d.ts:39-42`                                                                    |
| patch 语义：`{id, config}` **整块替换 config（不合并）**、可 `disabled: true`；`insert` 无 id 时追加到顶层、有 id 时只能插进 group                                                                                                                                                                     | `dsh-app-boot/lib/index.js:59-108`、`dsh-base/cordis.patch.yml` 注释                                       |
| `dsh-mcp-client` 是纯配置插件：`{transport:'stdio', serverName, command, args, env, cwd, toolCallTimeoutMs, failOnStartupError, reconnect}` 或 `{transport:'streamable-http', serverName, url, headers, …}`；工具名变 `mcp__<serverName>__<rawName>`，注册为普通 `ToolDefinition`，**模型原生可调** | `dsh-mcp-client/lib/index.js:738-756,166`                                                               |
| 但**没有任何随包 profile 挂载 mcp-client**，必须自己 patch 一行                                                                                                                                                                                                                           | 全树 `*-cordis.patch.yml` grep 无 mcp 行                                                                    |
| sdk/headless/acp profile **都不挂 agent preset roster**（只有 web 挂），故这些行都在 host 顶层、可按 id 直接寻址                                                                                                                                                                                  | `dsh-acp-app`/`dsh-sdk-app`/`dsh-headless` 的 patch 无 preset 行；对比 `dsh-web-app/cordis.patch.yml:387-425` |
| `dsh --profile sdk` 首次使用会从模板自举 profile；实测在**空 DSH_HOME、离线**下可完成（依赖全部 symlink 回 dsh 安装树）                                                                                                                                                                                  | 本次调查中用临时 DSH_HOME 实测 `--profile sdk --help` 成功                                                         |
| 官方客户端存在但**不在 dsh 的依赖树里**；npm `latest` dist-tag 停在过期的 `0.0.1-rc.1`（`next` 才是 0.1.5-rc.2）                                                                                                                                                                                   | registry 实查；`0.1.2-rc.1` 版本存在且 `dependencies: {"@deepseek-ai/dsh":"0.1.2-rc.1"}`                        |
| 稳定性声明：`dsh-sdk-protocol/README.md:114` 明写无协议版本协商、pre-release、无兼容承诺                                                                                                                                                                                                        | 该文件                                                                                                     |

---

## 3. 目标架构

```
┌─────────────────────────── 浏览器（书案 SPA） ───────────────────────────┐
│  UI：对话 / 上下文 / 轨迹（三个 Tab 仍从同一条本地事件流派生）              │
│  ├─ send()  → POST /api/prompt            （上行：一轮用户消息）           │
│  ├─ EventSource /api/stream               （下行：DSH 事件 / 工具请求）    │
│  └─ tool-bridge：收到 tool.request → 调 runTool() → POST /api/tool-result │
│  本地事件流（IndexedDB）：DSH 投影 + proposal/batch 本地副作用             │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTP（127.0.0.1:8790）
┌───────────────────────────────────▼─────────────────────────────────────┐
│ server/dsh-bridge.mjs                                                    │
│  ├─ DshRuntime：spawn 一次 `dsh --profile sdk --patch shuan.patch.yml`    │
│  │   ND-JSON：initialize → session/prompt ← session.event / session.status│
│  ├─ SSE 广播：把 session.event 映射后推给浏览器                            │
│  ├─ MCP 端点 POST /mcp（streamable-http）                                 │
│  │   handler → SSE 下发 tool.request → 等 /api/tool-result 回执            │
│  └─ GET /health · GET|POST /config（保留）                                │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ stdio（ND-JSON / MCP HTTP 回环）
┌───────────────────────────────────▼─────────────────────────────────────┐
│ dsh --profile sdk（常驻）                                                 │
│  原生工具行全部 disabled ← patch；唯一工具来源 = MCP(shuan) 的 9 个只读工具 │
│  会话权威：$DSH_HOME/sessions/<projectKey>/<session>/session.jsonl.zstd    │
│  用量/上下文分解：$DSH_HOME/storages/session_projcache/sessions/<id>.json  │
└──────────────────────────────────────────────────────────────────────────┘
```

**三条通道，两种方向**：`/api/prompt`（浏览器→桥→DSH）、`/api/stream`（桥→浏览器，单向推送）、`/api/tool-result`（浏览器→桥，工具回执）。MCP 工具请求复用同一条 SSE 下行，因此**只需要实现一次推送通道**。

---

## 4. 关键决策

### 4.1 D1 — 协议层自己写，不引官方客户端

| 方案                                          | 成本                                                                                    | 风险                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **A. 自写 ND-JSON（推荐）**                       | 桥内新增 \~150 行（写行、配对 id、分发通知、等待 idle）                                                   | 协议变更需自己跟；但已确认只有 3 方法 + 4 通知                                                                                               |
| B. `@deepseek-ai/dsh-sdk-client@0.1.2-rc.1` | 直接可用 `run(input,{sessionId,onNotification}) → {finalResponse, events, notifications}` | 它的 `dependencies` 含 `@deepseek-ai/dsh@0.1.2-rc.1`，会在仓库 node\_modules 里拉下一整套 dsh（npx 缓存那套实测 289M）；且 `latest` 是过期版本，必须写死版本号 |

**选 A**，理由：① 书案本来就必须自己消费原始 `session.event`（要做事件映射），客户端的封装收益有限；② 保持「桥零第三方依赖」的现状，不把 300M 的 dsh 拖进前端仓库；③ 避开 pre-release 版本耦合。协议层单独一个文件隔离，出问题可整体替换成方案 B。

### 4.2 D2 — 顺序：MCP 先行（修正此前的口头建议）

**关键约束**：书案现在的"工具"是写在 prompt 文本里的约定，由模型输出 JSON、书案解析后执行。一旦切到 DSH 原生循环，**这套约定就消失了** —— 模型将没有任何书库工具，只能凭上下文猜。所以：

- **不能**单独做会话迁移（会丢工具能力）。
- **可以**单独做 MCP 化：模型原生调工具后，DSH 的 agent-loop 自己会执行并把结果回灌，**外部 6 步循环当场失效**，每轮从 6 次 spawn 降到 1 次。
- 于是 Phase 1 一个人拿到两个主要收益，且不触碰会话层；Phase 2 再拿多轮记忆与常驻进程。

### 4.3 D3 — 会话权威与事件模型

- **DSH jsonl = 会话权威**：turn/step/工具调用/用量/标题都由它产生，不再由书案推导。
- **书案本地事件流保留**，但角色变为「UI 投影 + 本地副作用日志」：
  - 来自 DSH 的事件（映射后）由桥推送、浏览器 append；
  - `proposal.create` / `proposal.resolve` / `batch.applied` / `batch.undone` **仍由书案本地产生**（DSH 的事件词表里没有这些概念，且动作落地本来就是书案的 `applyStewardAction`）。
- 两者靠 `ts` 归并，现有 `FlowItem` / `Trajectory` 派生逻辑基本不动（下面 §6.2 的映射表刻意把 `turn`/`step` 一并带过来，正是为了复用轨迹的回合导轨）。

### 4.4 D4 — 浏览器通道用 SSE，不用 WebSocket

- 桥目前是纯 `node:http`、零依赖；SSE 是原生 HTTP 长连接，浏览器 `EventSource` 原生支持，**不需要 `ws` 依赖**。

- 上行本来就是普通 POST（提交一轮、回工具结果），无需双工。

- SSE 帧约定：

  ```
  event: session.event   data: {"sessionId":"s-…","event":{…}}
  event: session.status  data: {"sessionId":"s-…","status":"running"|"idle"}
  event: tool.request    data: {"callId":"…","name":"search_books","args":{…},"timeoutMs":120000}
  event: bridge.error    data: {"message":"…"}
  ```

- 断线：`EventSource` 自动重连。**MVP 不做事件补发**——接受「断线期间的事件只存在于 DSH jsonl」。若要补齐，后续加 `GET /api/session/:id/events?sinceSeq=`。

### 4.5 D5 — sessionId 与进程生命周期

- 一个桥进程持有一个 `dsh --profile sdk` 子进程（首次 `/api/prompt` 时懒启动）。
- 书案会话 id 直接当 DSH sessionId 用（字符集 `[A-Za-z0-9_-]`，安全；DSH 会用它做目录名）。
- 同一 sessionId 多轮 → SDK 服务端 `getOrCreateSession` 复用同一 agent → **这就是多轮记忆**。
- 子进程守卫：`exit`/`error` → 清空 pending、向所有 SSE 连接推 `bridge.error`、标记 runtime 不可用；下一次 `/api/prompt` 重新 spawn。
- 同一会话串行提交（书案 UI 已有 `busy` 闸门），桥侧再加一层 per-session 队列。

### 4.6 D6 — 工具边界靠 patch 收窄

在 patch 里把原生工具行 `disabled: true`（bash / pwsh / jobs / fs / fs-search / skill / subagent / subagent-fork / workflow / todo / goal / ralph / str-replace-editor / web），只保留 MCP 暴露的 9 个只读工具。

- 这样既省掉 \~7k tokens/轮，也符合书案的硬边界（Agent 不该碰用户文件系统，也不该有 shell）。
- ⚠️ **一次关一组、每关一组跑一次 `--dump-config` 与一轮真调用**：有些行之间有依赖（例如 `compaction-basic` 用 `ctx.get` 读 `tool-result-pruner`，二者必须同 realm），关错会得到运行时告警或功能静默失效。
- `agent-instructions` 行**保留**（它是 `AGENTS.md` 的读取者，见 §6.5）。

---

## 5. Phase 1 · 书库工具 MCP 化

**目标**：模型原生调用 9 个只读工具；外部 6 步循环与假 `toolCalls` 协议删除。

### 5.1 patch 文件 `server/shuan.patch.yml`（M1 已落地）

> **落点与本文件路径的差异**：`.gitignore` 里有 `/agent/`（那是 DSH 运行时目录，装着独立 API Key 与会话），所以覆盖层放在**受版本控制的 `server/`**，与 `dsh-bridge.mjs` 同级。桥用 `fileURLToPath(import.meta.url)` 解析绝对路径再传 `--patch`——子进程的 cwd 是 `DSH_HOME`，相对路径会解析错。
> 想零改代码的话，也可以整段贴进 `agent/dsh-home/cordis.patch.yml`（home 层，对所有 profile 自动生效），但那份不受版本控制。
> M1 实际落地的内容与下面这份**有两处不同**：① `agent-instructions` 行**没有动**（避免整块替换 config 时误丢键，M1 采取最小风险策略）；② 多关了 `plan-mode`（对读书管家无意义，且它往系统提示注入一大段英文策略文本）与 `session-title-llm`（headless 每步新建会话，标题 LLM 调用无人消费，每条用户消息最多白付 6 次；**M3 换常驻会话后应恢复这一行**）。

```yaml
# 书案的 dsh 覆盖层：换人格 + 收窄工具 + 挂 MCP
- id: system-prompt
  config:
    includeHarnessIdentity: false
    persona: >-
      你是「书案」阅读工作台的读书管家……（把现在 server/dsh-bridge.mjs buildTask 里的
      「你的能力 / 规则」两段搬到这里；输出格式段整段删除，因为不再要 JSON 信封）

- id: agent-instructions
  config:
    maxBytes: 65536          # ⚠️ patch 整块替换 config，必须把想保留的键一并重述

- id: tool-bash
  disabled: true
- id: tool-pwsh
  disabled: true
- id: tool-fs
  disabled: true
- id: tool-fs-search
  disabled: true
# …其余原生工具行同上（jobs / skill / subagent / workflow / todo / goal / ralph /
#   str-replace-editor / web），一次关一组

- insert:
    - id: mcp-shuan
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        transport: streamable-http
        serverName: shuan
        url: 'http://127.0.0.1:8790/mcp'
        toolCallTimeoutMs: 120000
        failOnStartupError: false
```

启动方式变为：

```
node <bin.js> --profile headless --patch <abs>/server/shuan.patch.yml "<用户消息>"
```

（M1 已在 `server/dsh-bridge.mjs` 的 `runDsh` 里接好这两个参数；Phase 2 只把 `headless` 换成 `sdk`，patch 与 MCP 端点都不动。）

### 5.2 桥新增 `POST /mcp`

- 用官方 `@modelcontextprotocol/sdk`（纯 JS、无原生依赖；本机 `profiles/node_modules` 里已有 1.30.0，但要在仓库里显式装一份），**Phase 1 唯一新增依赖**。
- 暴露 9 个工具，语义与 `src/modules/agent/tools.ts` 里的现有实现一一对应（模型侧最终会看到 `mcp__shuan__<name>`）。
- 每个 handler：生成 `callId` → 经 SSE 下发 `tool.request` → 等 `/api/tool-result` 回执 → 把 `ToolResult.content` 作为 MCP 文本结果返回。
- 失败语义：**浏览器离线 / 回执超时 → 返回 `isError: true` 与一句可读原因**，让模型自我纠正（"书库当前不可用，请让用户确认页面是否打开"），而不是把整轮搞崩。

### 5.3 浏览器新增 `src/modules/chat/tool-bridge.ts`

- 订阅 SSE 的 `tool.request`，用**现有的 `runTool(call, env)`** 执行（`env` 从当前 store 现场构造：`state` / `fieldCtx` / `events` / `ui`），把结果 POST 回 `/api/tool-result`。
- **这是整个计划里复用度最高的一处**：`tools.ts` 的 9 个工具实现与输出格式**原样不动**，只是"谁来调它"从书案循环变成 DSH。
- 注意：此时浏览器的 fetch 正挂在 `/api/prompt` 上，但 `await` 不阻塞事件循环，SSE 消息照常处理——现有 `busy` 闸门已保证不会并发两轮。

### 5.4 逐文件改动

| 文件                                | 改动                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `server/shuan.patch.yml`          | **新增**（§5.1）                                                                                                             |
| `server/dsh-bridge.mjs`           | 新增 `/mcp` 与 SSE 下发；`buildTask` 的巨型 prompt 缩成「人格在 patch 里 + 只发用户消息」；删 `extractJson` / `normalize` / `ACTION_DOC` / 工具清单拼接 |
| `src/modules/chat/tool-bridge.ts` | **新增**（§5.3）                                                                                                             |
| `src/modules/agent/loop.ts`       | 删外部 while 循环与 `MAX_STEPS`；`runAgent` 退化为「发一轮 + 收事件」。mock 分支要么保留成独立的 `runMockTurn`，要么让离线态直接显示"未连接"                        |
| `src/modules/agent/drivers.ts`    | dsh driver 换新桥协议；`hasExplicitIntent` / `planSuggestions`（mock 专用）保留                                                      |
| `src/modules/agent/context.ts`    | `buildContext` 退休；`ui.state` 现已是工具，按需查即可                                                                                 |
| `src/modules/agent/types.ts`      | 删假协议相关类型（`DriverReply.toolCalls`、`AskOptions.observations`）；`StewardContext` 仅在 mock 路径还有用时保留                            |

### 5.5 验收

- [ ] 轨迹 Tab 里出现 `mcp__shuan__*` 的真实工具调用，且同一轮里**连续多次**调用由 DSH 自己串起来（不由书案驱动）
- [ ] 一轮用户消息只 spawn 1 个 dsh 进程（桥日志/`ps` 可验）
- [ ] `contextBreakdown.toolsTokens` 从 \~7000 降到接近 0；`systemTokens` 反映书案自己的 persona
- [ ] 关掉浏览器页面后发问 → 工具返回可读错误而不是整轮失败
- [ ] 书库问答（统计 / 找书 / 引原文）结果与迁移前一致

---

## 6. Phase 2 · 常驻 SDK 会话

**目标**：一轮用户消息只提交一次；同一会话跨轮有记忆；事件与用量都来自 DSH。

### 6.1 桥新增 `server/dsh-runtime.mjs`

单一职责：把 `dsh --profile sdk` 当成一个长驻的、可按 sessionId 复用的运行时。

- `spawn(process.execPath, [BIN, '--profile', 'sdk', '--patch', PATCH], { env, cwd: WORKSPACE })`
- ⚠️ **stdout 是协议专用**（DSH 源码注释明写 "Stdout is reserved for protocol frames"）→ 桥自己的日志一律走 stderr，绝不能 `console.log` 到子进程的 stdout。
- `initialize({cwd, provider, model, reasoningEffort})`：`provider`/`model` 取自现有 `_shuan.json`（`deepseek-official` / `deepseek-v4-flash`）。
- `prompt(sessionId, text)`：
  1. 发 `session/prompt {sessionId, contentBlocks:[{type:'text', text}]}`
  2. 等该轮的 `turn/end`（或 `session.status: idle`）作为完成信号，带超时
  3. 期间收到的每条 `session.event` 实时广播给浏览器
- 不再需要：`readUsage`（按 mtime 猜 projcache 文件）——用量直接从 `assistant/message.usage` 取。**这一项删掉即消除了一个已知脆弱点**。

### 6.2 事件映射表（DSH → 书案）

| DSH 事件                    | 书案事件                     | 处理                                                                                   |
| ------------------------- | ------------------------ | ------------------------------------------------------------------------------------ |
| `user/message`            | `user.message`           | **只认 `source.kind === 'user'`**（DSH 把注入的上下文也写成这个事件类型：工作区指令 AGENTS.md → `agent-instructions`，运行时上下文 → `plugin`，见 §6.5）；回显与本地先行 append 配对（§6.3）。**迁移后去掉 `mentionPrefix` 前缀拼接**——有真工具了，`@《书名》` 原文足够          |
| `assistant/message`       | `assistant.message`      | `payload.usage` 取 DSH 的 `usage`（含 `interrupted`）；`step` 一并写入                         |
| `tool/call`               | `tool.call`              | `arguments` 是**原始 JSON 字符串**，需 `JSON.parse`；`callId` 作为与 result 的配对键；带 `turn`/`step` |
| `tool/result`             | `tool.result`            | `message.content` 的文本块即摘要；`error` 存在 → `ok:false`                                    |
| `turn/start` / `turn/end` | 不入书案流                    | 用作回合边界与完成判定                                                                          |
| `step/start` / `step/end` | 不入书案流                    | 可选：映射进 `tool.call.payload.step`，让轨迹泳道无需改动                                            |
| `assistant/chunk`         | 不入书案流                    | 将来要做逐字流式时，这是唯一来源（现在不做）                                                               |
| —（桥侧失败）                   | `error`                  | spawn 失败 / 协议错 / 超时                                                                  |
| —                         | `proposal.*` / `batch.*` | **保持浏览器本地产生**，DSH 不认识                                                                |

### 6.3 事件流回传与配对规则

- **user.message 去重**：书案 `send()` 仍先本地 `append('user.message', {text, mentions})`（保留 mentions 这种 DSH 不知道的元数据），并推入 pending 队列。收到 DSH 回显的 `user/message` 时**不新增事件**（只消化 pending；DSH 的 `seq`/`time` 不回填 —— 落地形态与本文原计划不同），pending 为空时才新增（比如消息来自其他客户端）。**进入配对与建行的前提都是 `source.kind === 'user'`**：DSH 把注入的上下文（工作区指令 / 运行时上下文）也写成 `user/message`，它们既不吃 pending 也不建行。单标签页串行发送，FIFO 配对是安全的。
- **顺序**：桥按 DSH 的 `seq` 递增推送；浏览器若发现跳跃（断线），只标记"有缺口"，不强行补齐。
- **busy 状态**：由 `session.status` 驱动（`running`/`idle`），比现在靠 `finally setBusy(false)` 更准。

### 6.4 逐文件改动

| 文件                                      | 改动                                                                                                                     |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `server/dsh-runtime.mjs`                | **新增**（§6.1）                                                                                                           |
| `server/dsh-bridge.mjs`                 | 删「每步 spawn + buildTask + 解析 JSON」整条链；新增 `/api/prompt`、`GET /api/stream`、`POST /api/tool-result`；保留 `/health`、`/config` |
| `src/modules/chat/session/store.tsx`    | 新增远端事件入口（`appendRemote(event)`）与配对/去重；`append` 语义不变                                                                    |
| `src/modules/chat/ConversationPane.tsx` | `send()` 改为「本地 append → POST /api/prompt → 订阅 SSE 增量」；接 `session.status` 驱动 busy                                       |
| `src/modules/chat/tool-bridge.ts`       | 通道不变（Phase 1 已建）                                                                                                       |
| `src/modules/agent/*`                   | 同 §5.4；`runAgent` 彻底移除                                                                                                 |

### 6.5 workspace 与 `AGENTS.md`

- `initialize.cwd` 决定 session header、`AGENTS.md` 发现链与 fs 沙箱根。**必须是仓库之外的专用空目录**（默认 `~/.shuan/workspace`，落地见 §9.3 第 7 条）：既避免模型的文件工具碰到用户仓库（即便 Phase 1 已关掉 fs 工具，这仍是纵深防御），也断开下面那条注入链。注意仓库内的子目录（哪怕 `agent/workspace`）都不行 —— 链找的是 `.git`，不是自己这一层。
- `AGENTS.md` 的正确用途：**放"字段语义 / 查询约定 / 别把整库塞进上下文"这类元指令**，不放数据。已知坑：① 整文件常驻、超 `maxBytes: 65536` 时先丢弃更宽的整个文件；② **没有 watcher**，只有 `read`/`write`/`edit` 成功后才刷新——所以它不适合放会频繁变化的内容。
- **实测后果（这条链真的会咬人）**：M3 落地时把 cwd 写成了 `DSH_HOME`（默认 `<repo>/agent/dsh-home`），发现链于是顺着 `.git` 走到仓库根（`baselineIdentity.projectRoot = "../.."`），**整篇开发规范 `AGENTS.md` 每轮都作为上下文注入**（`source.kind='agent-instructions'`）。它既占上下文，也以 `user/message` 事件的形式混进书案事件流（后者已由 `mapDshEvent` 按 `source.kind` 过滤，见 §6.2）。零额度复现：同一个仓库内的 home，只换 workspace 位置、用假 Key 跑一轮，就能看到 `agent-instructions` 出现 / 消失。

### 6.6 验收

- [ ] 连续两轮提问，第二轮能引用第一轮（例如先问"统计"再问"那其中未读的呢"）
- [ ] 整场对话只启动过一个 dsh 进程
- [ ] 助手消息的 token 用量来自 `assistant/message.usage`，且 `readUsage` 已删除
- [ ] 关掉桥再重启 → UI 历史仍在，但模型不再记得前文（§7 的已知限制，行为与今天等价或更好）
- [ ] 轨迹的回合/泳道渲染无回归

---

## 7. 已知限制与风险

| 风险                | 说明                                                                       | 缓解                                                                                                |
| ----------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| **跨桥重启丢上下文**      | SDK 服务的 `createSession` 只 `create`，**不读持久历史**：同 sessionId 在新进程里是全新 agent | 让桥常驻（`npm run agent` 长期运行 / launchd）。注意**这不是回退**——今天的架构本来就是每步一个新会话、多轮记忆为零                         |
| 需要真·跨重启恢复         | 只有 ACP 的 `session/resume` 能做（且要求 cwd 一致、拒绝 subagent 会话派生）                | 单列为 Phase 3 备选；届时把 `dsh-runtime.mjs` 换成 ACP 客户端（`@agentclientprotocol/sdk@1.4.0` 已在本机 profiles 里） |
| 协议无兼容承诺           | `dsh-sdk-protocol` README 明写 pre-release、无协商                             | 协议层隔离在单文件；出问题可切回 headless 路径                                                                      |
| MCP + 浏览器不在线      | 工具请求会挂在半空                                                                | `toolCallTimeoutMs` + `isError` 兜底；桥侧把"无 SSE 连接"直接判失败                                             |
| patch 整块替换 config | 只想改 `maxBytes` 却丢掉其它键                                                    | 每次改 patch 后跑 `--dump-config` 对比                                                                   |
| 关工具行关错            | 有插件间依赖（compaction-basic ↔ tool-result-pruner 需同 realm）                   | 一次一组、每组跑一轮真调用验证                                                                                   |
| 双事件流不一致           | DSH 事件与本地事件可能重复/乱序                                                       | §6.3 的 FIFO 配对 + seq 单调推送                                                                         |

---

## 8. 回滚

- Phase 1 期间**保留旧路径**：桥同时挂 `/ask`（旧）与 `/api/prompt`（新），用环境变量（如 `SHUAN_RUNTIME=headless|sdk`）切换；前端一个开关决定走哪条。
- Phase 2 完成后旧路径再删（此时 `buildTask` 等已被 replace，回滚靠 git 而非运行时开关）。
- 每个 Phase 单独一个 PR，避免"两个变量一起动"。

---

## 9. 工作量与里程碑

| 里程碑    | 内容                                                             | 估时      |
| ------ | -------------------------------------------------------------- | ------- |
| M1     | `server/shuan.patch.yml` + 收窄工具行 + 换 persona（**先不接 MCP**）✅ 已落地 | 0.5 天   |
| M2     | 书库工具 MCP 化 + SSE 下行 + 浏览器工具端 ✅ **已落地**（实现与计划的偏差见 §9.1）         | 1.5–2 天 |
| M3     | 常驻会话运行时 + 事件映射 + store 配对 ✅ **已落地**（偏差见 §9.3）                  | 1.5–2 天 |
| M4     | 清理 `context.ts` / `readUsage` / 假协议类型 / 旧 `/ask`，更新架构页与 README | 0.5 天   |
| M5（可选） | ACP 以获得跨重启 resume                                              | 1–2 天   |

M1 当天就能量到收益（`toolsTokens` 掉到接近 0）。

### 9.1 M2 实现与计划的偏差（以落地为准）

1. **MCP 服务器是手写的 stdio 服务器，不是计划 §5.2 写的 streamable-http + 官方 SDK。**
   原因：npm 在开发沙箱不可用（`~/.npm` 权限），且桥本来就是零依赖风格；MCP 的 stdio 传输只是「每行一个 JSON-RPC 对象」，本项目只需 `initialize` / `tools/list` / `tools/call` 三个方法。
   代价：协议层由自己维护（已用 dsh 侧那份**官方 SDK 客户端**做过一致性验证）。
   实现：`server/shuan-mcp.mjs`；patch 里以 `command: !!js process.execPath` + `args: [!!js process.env.SHUAN_MCP_SCRIPT]` 挂载，路径不写死。
2. **工具数 9 → 10：新增 `propose_actions`。** 这是计划漏掉的一环 —— 一旦切到 DSH 原生工具循环，原来承载写动作的 `suggestions` JSON 信封就没了，打标签/归类/加批注会整块失效。现在写动作也是一个 MCP 工具，但它的执行体只是「提交建议」：浏览器收到后仍走原来的信任档落地（`settleSuggestions`），删除类与界面跳转类照旧强制确认。白名单校验从桥移到了浏览器（`ACTION_SCOPE`）。
3. **旧路径保留**：`/ask`、`loop.ts` 的本地循环、`buildContext` 都还在（分别服务回滚与离线 mock），清理归 M4。
4. **计划里的「/api/prompt」提前到 M2** 落地（否则前端没有可用的新调用），M3 只做常驻会话与事件流。

### 9.3 M3 落地说明（以落地为准）

1. **`server/dsh-runtime.mjs`**：一个常驻 `dsh --profile sdk` 子进程 + 手写 ND-JSON 协议层（`initialize` / `session/prompt` / `shutdown`，通知 `session.event` / `session.status`）。书案的会话 id 直接当 DSH 的 sessionId 用；同一个 id 的第二轮续在同一个 agent 上 —— 这是多轮记忆的来源。桥退出（含 `--watch` 重启）时会收掉子进程。
2. **一轮的结束以 `turn/end` 为准**（与 headless 的判定一致）：`reason.kind === 'error'` 时把 `code: message` 作为本轮错误返回，前端落一条 `error` 事件。
3. **用量分两个来源，各管一段**（计划里原写「用量改从事件取」，实测需要拆开）：
   - 事件里的 `usage` 是**每次调用**的真实计数（`inputTokens` = 未缓存输入、与投影缓存的 `last.buckets` 完全一致）→ 助手消息的 token 数走它；
   - `contextBreakdown`（系统/工具/消息）与 `contextPressure`（窗口/占用）**只存在于投影缓存**，事件里没有 → 新增 `GET /api/usage?sessionId=`，按 sessionId 精确读文件（替掉 M2 的「按 mtime 猜」）。
     两者在 UI 上合流：会话级读数只并入「最后一条助手消息」的五个上下文字段，绝不覆盖事件里更精确的 token 计数。
4. **工具事件改由 DSH 事件流提供**（`tool/call` + `tool/result`，靠 `callId` 配对补工具名）；浏览器侧的 `tool-bridge` 因此**不再自己写 tool 事件**，只负责执行与回执 —— 否则同一行会出现两遍。
5. **多步的中间说明恢复显示**：headless 只回最后一条助手消息，而事件流每个 step 都有一条 `assistant/message`，因此「我先查一下书库」这类中间话术会照常出现在对话流里（与 M2 之前的外部循环体验一致）。
6. **`session-title-llm` 已恢复**（M1 曾关掉）：常驻会话下一次会话只触发一次标题调用，标题经 `/api/usage` 回填到书案的历史列表；只回填一次，用户之后改名不再被覆盖。
7. **工作目录与 `DSH_HOME` 分开，且默认在仓库之外**（`~/.shuan/workspace`，可用 `SHUAN_DSH_WORKSPACE` 覆盖）：M3 最初把 `cwd` 写成了 `home`，于是 DSH 的指令链顺 `.git` 找到仓库根的 `AGENTS.md` 并每轮注入（见 §6.5）。现在 `spawn` 的 cwd 与 `initialize.cwd` 都用它，桥启动时会创建该目录（失败时报出目录名与处置，不抛裸栈）。**代价**：DSH 的会话按 workspace 分目录存放（`sessions/--<workspace>--/<sessionId>/`），换目录后既有会话的模型记忆不再连续；书案 UI 的历史与用量读数不受影响（用量来自 `projcache`，不按 workspace 分）。

### 9.5 M4 落地说明（以落地为准）

1. **删掉的死代码**（旧路径，前端已不再调用）：
   - 桥：`/ask` 路由、`buildTask`（巨型 prompt 拼装）、`ACTION_DOC`、`normalize`、`KIND`、`extractJson`、`runDsh`（headless spawn）、按 mtime 猜文件的 `readUsage`。桥从 756 行降到 523 行。
   - agent：dsh 驱动的旧 `ask`（走 `/ask` 的那条）、`mapUsage`、`ContextExtra.transcript`、`StewardContext.transcript`、`AskOptions.transcript`、只写不读的 `loop` 数组、`TurnMessage`。
     （`ContextExtra.transcript` 是第一轮调查时就标出的死字段：算了但没人读 —— 这轮清掉了。）
2. **保留的「假协议类型」是有用的**：`DriverReply.toolCalls` / `AskOptions.observations` 仍被**离线示例驱动**使用（它自己在本地跑多步循环）。删掉它们等于删掉离线演示，而 README 把示例驱动写成了功能之一，因此没有删。`AgentDriver.ask` 改为可选，并在 `runAgent` 里显式要求它 —— 真实驱动不走这条路。
3. **STUB 冒烟模式迁到新路径**：`SHUAN_DSH_STUB=1` 不再伪造 JSON 信封，而是按 M3 的真实事件形状把一轮跑完（含一次**真实**的工具调用，工具仍由浏览器执行）。等于「不花额度、不起 dsh」也能端到端验证桥 + 前端。
4. **R6 守卫改指向 MCP 服务器**：动作白名单不再由桥过滤（`KIND` 已删），给模型的动作说明在 `server/shuan-mcp.mjs` 的 `ACTION_DOC` 里，`check-boundaries.mjs` 现在校验它与 `ACTION_SCOPE` 同源。
5. **修掉「切页断链路」**（§9.2 / §9.4 都挂着的那条）：把 `settleSuggestions` / `undoBatch` 抽到 `src/modules/chat/steward-actions.ts`（只依赖 getState/dispatch 与会话写入），新增 `src/modules/chat/BridgeHost.tsx` 挂在 **App 层**（路由之外）持有连接与处理器；`busy` 与「待配对的用户消息」改放模块级状态（`bridge-state.ts`），页签也由 App 发布给它。对话页因此只负责发消息与渲染。
   - 实测：发送后立刻切到图书馆页，工具调用仍被执行（`tool.result ok: true`，内容是真的书库统计）、事件照样落库、切回来仍能看到这一轮。
6. **API\_VERSION → 3**：`/health` 报 3，前端 `REQUIRED_BRIDGE_API = 3`。**旧桥（api 2）会显示「本地桥是旧版本，需要重启」并且不自动切到 dsh 驱动** —— 这是有意的，宁可比莫名其妙的 404 好。
7. **文档同步**：架构页重写运行时层（9 → 12 个节点：拆出 MCP 工具服务器 / 常驻会话运行时 / 会话事件映射 / 桥链路宿主，`上下文拼装` 改为「界面状态与工具环境」）；两条数据流（对话执行流、用量与计时流）按真实路径重写；README 的用量采集、上下文协议（换成通道表）、分层清单同步；节点数 48 → 52（README + 产品演进）。

### 9.7 工具契约的单一事实源（M4 之后补的）

M2 把工具的**执行体**留在浏览器、**模型侧契约**搬到 MCP 服务器，于是工具从「一处写」变成「跨进程双写」——这是迁移引入的新耦合，不是一个遗留问题。当前状态：

| 事项      | 状态                                                                                                                                                                            |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工具名两侧一致 | ✅ 9 个只读工具 + 1 个写动作入口（`propose_actions`）                                                                                                                                       |
| 守卫      | ✅ `check-boundaries.mjs` 的 **R8**：MCP 工具集必须 = 书案 `TOOLS` ∪ `{propose_actions}`（例外显式写在脚本里，而不是放宽守卫）。已在两个方向上验证能拦住漂移                                                              |
| 死字段     | ✅ 删掉 `ToolSpec.params` / `example`（旧桥拼 prompt 用的；`params` 的注释当时还写着「给人话与给模型的双用」，M2 后已不成立）。`ToolSpec` 收敛为 `{ name, description }`——`description` 仍在被设置页 tooltip、插件页表格、上下文 Tab 读 |
| 文档漂移    | ✅ 架构页「技能 4 条」订正为 2 条                                                                                                                                                          |

**能力层扩展点的边界**（此前不存在于文档，而它决定了「插件体系要不要升级」）：

- 要加**与书案数据无关**的 agent 能力（联网、外部服务）→ 走**外部 MCP 服务器**。注入路径已经现成：`shuan.patch.yml` 的 `dsh-mcp-client` 行，将来 ACP 还能按会话注入（`session/new.mcpServers`）。**不需要改书案任何代码。**
- 要加**动书案数据**的能力（数据在浏览器 IndexedDB，外部进程够不到）→ 才需要内部注册表（架构页 `ext-tool` 那条规划）。
- **暂不做**完整插件体系（ToolRegistry / ActionRegistry / EventHookRegistry）：目前唯一注册者是书案自己；写动作的封闭联合背后是可撤销的反向动作语义，插件化成本远高于工具。**触发条件**：出现第二个提供方（插件包 / 企业定制 / 另一个前端）。

### DSH 程序随仓库发布（2026-09-20）

- 先前只有锁定版本依赖；现将 DSH 与 DeepSeek 组件的原始 npm 发布文件纳入 vendor/dsh，保留每包许可证与校验清单。
- 所有 DeepSeek 包均从仓库内 file 依赖安装，`.npmrc` 使用 install-links；通用第三方依赖仍需 npm 安装，模型服务仍需联网。
- 空目录 / 空 npm 缓存且 DeepSeek registry 不可用时，npm ci 与 SDK/MCP 桥验收必须通过（npm run verify:vendor）。默认 SDK profile 的初始化只链接已有组件，不另下 DSH。
- Key、个人配置和会话继续保留在忽略的运行目录内。

### 项目独立 DSH 的落地偏差（2026-09-20）

- 程序改由项目依赖安装，固定 @deepseek-ai/dsh 0.1.2-rc.1；不再扫描 npx 缓存，SHUAN_DSH_BIN 仅为显式覆盖。
- DSH_HOME 保持原 agent/dsh-home；workspace 默认变成家目录 .shuan/workspaces 下的项目路径摘要目录。旧共享 workspace 不搬动，书案 IndexedDB 不变；可显式指定旧目录，但跨桥重启的模型记忆仍是原有 SDK 限制。
- Key 优先来自书案配置，其次 SHUAN_DEEPSEEK_API_KEY；不再继承个人 DEEPSEEK_API_KEY。
- npm start 同时启动前端与桥并负责退出；开发时需要桥自动重启仍使用 npm run agent 配合 npm run dev。
- 首次 SDK profile 初始化仍需网络；未将 DSH 源码或模型服务复制进仓库。

### 9.6 之后还没做的（明确不在 M1–M4 范围）

- **跨桥重启丢上下文**：SDK 服务不读持久历史；要跨重启恢复只有 ACP 的 `session/resume`（M5）。
- **非当前会话的事件会被丢弃**（只处理当前会话的帧）。
- **`settleSuggestions` 的信任档读数**：每批建议现读 localStorage，没有做跨标签页同步。
- **`agent/dsh-home` 是运行时目录**（被 .gitignore 忽略），换机器需要重新配置运行目录与 Key。

### 9.4 M3 遗留

- **切页仍会断链路**（计划里曾打算在 M3 一并修）：SSE 连接与处理器注册仍在对话主区。修法是把连接提到 App 层，但那需要把 `settleSuggestions` / `undoBatch` 从 ConversationPane 抽成不依赖页面的模块函数 —— 本轮没做，仍列为 M4 之前的一项。
- **跨桥重启丢上下文**：SDK 服务不读持久历史（见 §7），`node --watch` 重启桥同理。要跨重启恢复只有 ACP 的 `session/resume`（M5）。
- **非当前会话的事件会被丢弃**：`onEvent` 只处理 `sessionId === 当前会话` 的帧（见 §9.2 的同一处限制）。
- **`/ask` 与 `readUsage`（按 mtime 猜）仍在**，只服务回滚路径，M4 清理。

### 9.2 M2 遗留

- **「桥是旧进程」这件事已经两次造成困惑**（症状：前端打 `/api/prompt` 撞兜底 404，界面只剩一句 `not found`）。三道防线已就位：① `/health` 暴露 `api`（1 = 旧 `/ask`；2 = `/api/prompt` + SSE + 工具回执），前端拿 `REQUIRED_BRIDGE_API` 比对——旧桥会弹一次可操作提示，且不自动切到 dsh 驱动；② 未知路由的 404 文案直接写明「桥是旧进程，重启 `npm run agent`」；③ `npm run agent` 改为 `node --watch`——只有桥自身的代码需要重启（patch 与 MCP 脚本都是每次 spawn 现读/现起），因此改完桥代码会自动重启，不再依赖人记得。
- **切页会断工具链路**：SSE 连接与工具处理器注册在对话主区，切到图书馆/笔记页会卸载它，此时在途的工具调用会返回「书案页面尚未就绪」。旧架构在同一位置也有边界（外部循环也住在对话主区），所以不是新引入的，但更显性。修法：把连接与处理器提到 App 层（需要一个不依赖页面的 `settleSuggestions`），建议在 M3 一并做。
- **用量仍从投影缓存按 mtime 读**（`readUsage`），M3 改由 `session.event` 实时取。
- **真实模型下的端到端**（模型自己选 `mcp__shuan__*` 并多步调用后给出回答）需要一次 API 调用，由用户在书案里实测。

---

## 10. 不在本计划内

- **把书库搬到桥侧**：这是与本文正交的另一条路（工具全在 Node 侧、MCP 直连、无需回调）。收益是砍掉浏览器回调链，代价是 `library` 的 store/reducer/IndexedDB 要迁一层。若将来 MCP 回调链成为瓶颈，再单独评估。
- **改用 headless 的替代方案**：不换 profile、只优化 spawn 成本（如复用进程、加 `DSH_TELEMETRY_DISABLED`）——治不了"无多轮"这个根因，只作为应急。
- **DSH 的 `mode: 'ptc'`**：让模型写一段程序批量调用工具（`await tools.name(args)`）。MCP 稳定后可作为单独实验，届时能一次查多个字段而不用多轮往返。
- **`library.query` 等界面动作**：仍是书案本地动作，不进 MCP（只读工具与写动作的边界保持现状）。



## Web 接入补充（2026-09-24）

本机试用同样从 npm run start:web 启动并访问 http://127.0.0.1:8787；npm start 的 5173 是原本地模式，启动日志会提示区别。首次主人账号初始化及隐藏密码输入步骤见 README。

新增 server/web-server.mjs 作为公开同源入口；原本地桥只绑定回环地址，按身份由 server/web-runtimes.mjs 管理。Web 游客默认配置不暴露设置与 Key，十次额度由服务端计数；主人可管理配置且无每日次数限制。书案仍是事实源：游客 IndexedDB、主人 SQLite，不将 DSH 日志作为书库或会话权威。

每个身份的 home/workspace、SSE、工具回执分别隔离；参数中的会话 id 校验后才可访问，内部 tool-call 不经公开网关暴露。请求绑定页面身份，旧标签页不能在登录切换后提交旧数据。进程空闲回收后，首轮以浏览器提供的近期摘录补充上下文，原 SDK 不恢复持久历史的限制仍然存在。

偏差与遗留：当前 Web 为单机部署，运行记录不自动清理；主人大快照上限 100 MiB，跨设备并发写入以版本冲突明确拒绝。首次迁移走完整导出/导入，不在登录时自动搬游客数据。验证命令与正式启动环境见 README 的 Web 发布模式。

### 9.11 Mac 桌面接入（2026-10-14）

Electron 复用桥、MCP、SDK 与现有工具执行体。安装内提供 DSH 和 Node 运行资源；桥的 home/workspace 位于应用数据目录，模型 Key 仅本机，不随 CloudKit 上传。桥使用动态回环端口和进程专用访问凭据，MCP 继承该凭据与 Electron Node 子进程模式；页面使用固定 shuan 应用来源，不能直接调用文件系统或任意 IPC。

书案本机 SQLite 和附件是事实源；CloudKit 仅传输不可变修改记录。历史回流更新会话投影，绝不重放已应用建议或导航。常驻 SDK 的历史恢复限制仍然存在，跨应用重启不能把已同步历史当作完整 DSH 执行上下文恢复。

验证入口为 `npm run verify:desktop`、`npm run verify:sync`，发布与 Apple 配置见 [Mac 与 iCloud 配置](Mac与iCloud配置.md)。偏差/遗留：当前未配置容器/profile，真实双 Mac CloudKit 联调后续执行；本机离线功能、开发打包和隔离副本验证可以先完成。首次浏览器迁移通过完整导出/空桌面库导入，不读取或删除旧浏览器数据。

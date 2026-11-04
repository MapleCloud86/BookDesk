# Mac 客户端与 iCloud 同步实施计划

**Goal:** 将现有书案交付为可本机运行、离线保存、具备 CloudKit 同步接入的 Electron Mac 客户端。

**Architecture:** React 继续负责界面；桌面宿主通过受限 preload 接口提供 SQLite 存储。原文件按 SHA-256 独立保存；CloudKit 私有库同步独立修改记录和附件。书案保留事实源，DSH 只执行；远端数据合并不执行 Agent 建议、不改变导航。

**Tech Stack:** Electron、现有 React/Vite、Node SQLite、Swift/CloudKit CKSyncEngine。

用户已批准 Mac 优先，移动端以后考虑。2026-10-14 补充：尚无 CloudKit 容器/profile，先完成本地开发和配置说明；真实 iCloud 联调与双 Mac 云端验收由配置完成后执行，不作为本地测试结论。

## 交付范围与边界

- 安装包内含前端、DSH 与所需运行资源；用户无需 Node 或终端命令。
- SQLite 与原文件位于应用数据目录，配置与 DSH workspace 不写入安装目录。
- 书籍、分类、批注、会话、事件、阅读锚点可同步；窗口/信任档/Key/译文缓存/DSH 运行目录仅本机。
- 不新增书案账号、共享协作、iOS 或 Windows 客户端。
- 外部配置：Apple Developer Team、Bundle ID、CloudKit container、含 CloudKit 权限的 profile。构建变量明确校验，未配置时仅禁用同步，离线功能继续工作。

## 数据契约

- preload 只提供 storage.read/write/export/importEmpty、sync.status/configure/run/resolve、运行错误/退出保存与变更通知，不暴露通用文件/进程/API 调用。
- 读写返回 `{value, revision}`。写入携带读取基线，计算用户真正改动的字段，避免旧界面快照覆盖新增远端数据。
- SQLite 持久化键值投影、设备 ID、递增逻辑时钟、独立修改记录、上传队列、同步游标。
- 修改记录带唯一 ID、设备 ID、逻辑时钟、目标字段、读取到的父版本；幂等合并、因果排序，不使用机器墙上时钟裁决。
- 书籍/分类/批注/会话有存在标记；删除与并发修改时删除优先，已观察删除后明确恢复才可重新建立。
- 批注文本并发版本保留，可在同步面板查看并选择；同字段普通元数据采用稳定顺序裁决。
- 会话事件保留唯一 ID 和原始数据，只投影历史。同步不重新调用 applyStewardAction，事件 seq 为投影顺序。
- 原文件与正文附件按摘要保存。正文块 ID、目录与批注锚点原样同步，不依赖另端重新解析一致性。
- CloudKit record type 为 ShuanRevision/ShuanAsset，自定义私有 zone 为 ShuanWorkspace。Swift helper 使用 CKSyncEngine；游标只能在远端修改被本机事务接收后推进。
- 首次同步绑定 Apple 用户标识；账号变化暂停同步并保留本地内容，禁止自动上传到另一账号。

## 实施任务

### 1. 本机存储与合并

新增 `desktop/store.mjs`、`desktop/replica.mjs`、`scripts/desktop-store.test.mjs`。
先运行失败测试，再实现事务存储、原文件拆分、备份空库导入、细粒度修改与冲突保留。
验收：双副本离线修改、反序接收、重复接收、删除/旧设备、笔记并发、事件历史、附件校验、重启与失败原子性。

### 2. Electron 宿主与迁移

新增 `desktop/main.cjs`、`desktop/preload.cjs`、桌面运行服务及构建脚本；修改平台 kv、AccessGate、StorageTransfer。
受限 IPC + context isolation + sandbox；页面内容不能调用任意本机能力。使用应用专用回环服务加载站内资源，保留现有 PDF.js/字体 URL。
桥与 DSH 使用安装内资源、专用可写目录和 Electron Node 子进程模式；验证冷启动、退出清理及真实 DSH 假 Key 启动。
首次迁移只向空桌面库导入完整备份，已有数据拒绝，不触碰旧浏览器库。

### 3. CloudKit 接入与状态

新增 `desktop/native/CloudSync.swift`、helper 编译脚本、Node 同步协调器及隔离同步测试。
先测试失败/部分确认/崩溃重试/账号变化，再实现持久上传队列和原生 API。错误保留本地内容与未上传队列。
设置显示同步状态、待上传数、手动同步、账号变化提示、并发批注版本；不在界面放 Team ID、构建路径等开发参数。

### 4. 阅读锚点和界面更新

修改 reader 位置恢复与平台存储通知、library/chat 水合。收到远端内容后更新当前数据，不跳转、不重复执行动作；并发本机保存仍按基线产生修改。
阅读位置按 book ID + block ID + fraction 保存，最远进度独立记录；同步不覆盖本机窗口偏好。

### 5. 打包与文档守卫

新增 Mac 打包配置和发布配置说明，更新 README、产品演进时间线、DSH 接入偏差及架构页。
Apple profile/签名材料不进入仓库。开发构建可无 CloudKit 权限，正式同步构建必须有 entitlement/profile，公证参数由外部提供。
新增自动守卫覆盖桌面权限隔离、资源路径、同步事实源与可运行命令。

## 验收命令与证据

- `npm run check`、`npm run build`。
- `npm run verify:desktop`：自行构建/起桌面与隔离数据目录，验证保存、重启、迁移、权限、关闭退出；不得使用用户数据。
- `npm run verify:sync`：本机真实 SQLite 副本与隔离传输，验证数据合并和失败恢复。
- `npm run verify:nav`、`npm run verify:pdf`、`npm run verify:translate`、`npm run verify:bridge`、`npm run verify:runtime`、`npm run verify:vendor`；存储变化另跑 `verify:web` / `verify:web:runtime`。
- 编译 Swift helper；无容器时状态必须明确不可用，不能调用为同步成功。
- Mac 安装包启动测试。云端验收延期原因由用户明确指定：需完成 Apple 容器/profile，再使用两个真实 Mac 验证。

## 失败与恢复

- 所有写入先落本地事务，断网保留上传队列；只有确切云端确认才标记完成。
- CloudKit 状态与下载结果同次事务接收，崩溃后可幂等重试。
- 关闭应用先请求界面落盘，再停止桥/DSH；持久化失败展示错误，不静默丢弃。
- 停用同步仍可使用本机数据和导出完整备份。升级不改安装外数据路径；原浏览器数据不删除。

## 实施记录

- [x] 检查代码、安装环境与现有签名证书。
- [x] 用户明确先完成本地开发，Apple 配置与云端验收后续执行。
- [x] 存储/副本测试通过。
- [x] 桌面启动/保存/迁移/退出通过。
- [x] Swift 编译与同步协调器验证通过。
- [x] 阅读锚点、界面更新与冲突查看完成。
- [x] 打包、文档和所有适用回归通过。


## 本地交付验收（2026-10-14）

| 范围 | 结果与证据 |
| --- | --- |
| 存储与同步 | verify:sync：18 项真实 SQLite 副本测试、5 项同步协调器测试通过；覆盖离线并发、删除、重复/反序下载、笔记冲突、附件分批依赖、故障后重试、账号变化与退出取消。Swift helper 编译通过，未配置权限时明确不可用。 |
| Electron | verify:desktop 通过：隔离数据目录、真实窗口、首次完整迁移、重启/退出保存、偏好与阅读锚点恢复、实际 EPUB/PDF 导入及 PDF 原版、笔记冲突与默认取消焦点；延迟数据读取期间的评分与对话回复仍保留。 |
| 安装包 | release/Shuan-0.1.0-arm64.dmg 已生成；实际打包 app 通过同一桌面验收及真实 DSH/MCP 假 Key 启动，认证失败信息明确，无握手超时。不使用个人书库或模型额度。 |
| 原有能力 | check、build、verify:nav、verify:pdf、verify:translate、verify:events、verify:epub、verify:bridge、verify:runtime、verify:vendor、verify:web、verify:web:runtime 均通过。 |
| 文档与边界 | README、产品演进、DSH 接入计划、架构页、AGENTS 与 Apple 配置说明同步；R12 约束桌面权限，R10 校验 54 节点、7 层、40 技术栈条目、6 链路、12 规则。 |

安装包为 Apple Silicon 本地开发版，最低 macOS 14，未使用 Developer ID 签名或 Apple 公证。Intel 构建、真实 CloudKit 权限/profile、两台物理 Mac 云端同步不在已验证范围；按用户要求，Apple 配置后继续真实联调，步骤见 `docs/Mac与iCloud配置.md`。本地测试不能证明云端已同步。

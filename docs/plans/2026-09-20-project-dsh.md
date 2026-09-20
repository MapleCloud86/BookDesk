# 项目独立 DSH 实施计划

**目标**：安装书案依赖即可获得固定版本的 DSH，不依赖个人 npx 缓存；由一个命令启动和停止前端、桥与运行时。

**已确认方案**：用户已确认采用项目依赖、独立配置、仓库外项目专属工作目录和统一启动入口。保留现有 DSH_HOME 与配置；版本固定为当前已接入的 0.1.2-rc.1，不在此次升级协议。

**架构**：桥只解析项目内 DSH（显式 SHUAN_DSH_BIN 仍可覆盖），按项目真实路径派生工作目录；专用环境变量提供 Key，避免继承个人全局 Key。Node 启动脚本管理两个服务，退出时清理它启动的子进程。浏览器会话仍为事实源。

**技术栈**：Node.js、npm lockfile、现有 DSH SDK stdio 桥、Vite。

## 实施顺序

1. 添加路径隔离回归测试并确认失败：项目内程序、不同项目不同 workspace、相对路径不随启动位置变化、无依赖时明确失败。
2. 固定 package.json / package-lock.json 中 DSH 版本；实现 server/dsh-paths.mjs 并接入桥；保留配置、修复未创建运行时时无法退出的问题。
3. 添加 scripts/start.mjs 和 npm start：前端或桥启动失败时停止另一个服务，Ctrl+C 同步停止。
4. 强化 scripts/bridge-verify.mjs：自启服务、临时目录、假 Key、验证项目内程序与真实 SDK/MCP；新增启动与退出验收。
5. 同步 README、架构页、产品时间线、DSH 迁移遗留和 AGENTS 启动入口。
6. 执行 npm run check、npm run build、npm run verify:bridge、路径与启动验收；架构页变更执行自启服务的导航验收。

## 兼容与代价

- 原 agent/dsh-home 保留，配置中的 Key 不变；外部环境提供 Key 改用 SHUAN_DEEPSEEK_API_KEY。
- 默认 workspace 改变会改变 DSH 日志分组；不搬动旧数据，书案历史仍保留。需要旧目录的用户可显式配置 SHUAN_DSH_WORKSPACE。
- 首次初始化 SDK profile 仍可能需要网络；不将模型服务改为离线运行。

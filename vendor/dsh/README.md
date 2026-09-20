# 随书案提交的 DeepSeek Harness

这里存放 DSH 及其 DeepSeek 组件的**原始 npm 发布代码**，不是下载脚本、Git 子模块或个人运行数据。版本沿用原锁文件，DSH 为 0.1.2-rc.1。

- 程序入口：[packages/dsh/lib/bin.js](packages/dsh/lib/bin.js)
- 包清单、来源、版本、原始 npm integrity 与逐文件 SHA-256：[manifest.json](manifest.json)
- 上游项目：[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)
- 每个包的 LICENSE 原样保留。DSH 与大部分组件为 MIT；Landlock 相关组件为 BSD-3-Clause，具体以各包 LICENSE 为准。

这些是可执行 JavaScript、配置与资源，包含包内原有声明文件；不是上游完整 TypeScript 开发仓库。文件内容未经书案改写。包内原有 README 是上游说明，不代表书案的运行方式。

## 安装与运行

在书案根目录运行 `npm ci`，npm 按本地 file 依赖将这些组件安装到项目 node_modules，再运行 `npm start`。根目录的 overrides 将所有 DeepSeek 组件固定到本目录，`.npmrc` 的 install-links 保证按正常依赖安装，正确处理第三方库的版本隔离。

克隆仓库后已拥有 DSH 程序，**无需再从 npm 下载 DeepSeek 组件**。通用第三方依赖仍需安装；模型调用仍需网络和独立 API Key。默认 SDK profile 从已安装组件初始化，不需另外下载 DSH。其他自定义插件不在这一保证范围内。

API Key、profiles 的用户配置、会话记录仍放在被忽略的 agent 运行目录中，不包含在这里。

## 更新约定

升级时整体替换目标版本的发布包，保留每个 LICENSE，更新清单、根依赖覆盖与锁文件。本目录不接收零散业务修改；书案定制继续放在 server 覆盖层与桥中。

`npm run check` 验证内置文件完整性、组件闭合与本地依赖来源；升级后必须在全新目录执行 `npm ci`、运行 SDK/MCP 桥验收并构建。不要把运行目录或个人 node_modules 整体复制进来。

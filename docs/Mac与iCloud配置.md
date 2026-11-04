# Mac 客户端与 iCloud 配置

客户端最低 macOS 14。当前用户明确先完成本地开发，Apple 容器与 provisioning profile 后续配置；未配置时不访问真实 CloudKit，数据仍保存本机。

## 运行与数据

- 开发：`npm ci`，然后 `npm run desktop`。
- app：`npm run package:mac:dir`。
- DMG：`npm run package:mac`，产物位于 release 目录。
- 验收：`npm run verify:desktop`、`npm run verify:sync`。脚本自行启动服务并使用临时数据目录。
- 首次迁移：浏览器版“导出完整数据（含对话）” → 桌面设置“首次迁移到桌面书库”。已有书籍/对话时拒绝导入。

持久数据目录由 Electron userData 提供，开发与安装包统一使用 ~/Library/Application Support/BookDesk。workspace.sqlite 是本机数据库，assets 目录保存按 SHA-256 命名的原文件和正文附件。不要将整个数据目录放入 iCloud Drive。完整备份导出可脱离 CloudKit 使用。

开发验收可通过 SHUAN_DESKTOP_DATA 指定一个独立目录；不要指向浏览器旧数据或生产书库。应用固定使用 shuan 协议来源，不随回环端口变化丢失偏好。正常关闭窗口会保存并退出整个应用；未完成保存时阻止退出并提示原因。

## Apple 配置步骤

1. 加入 Apple Developer Program，在 Certificates, Identifiers & Profiles 注册应用的明确 Bundle ID。默认开发标识是 cn.shuan.bookdesk；正式使用自己拥有的标识。
2. 注册 CloudKit helper 的明确 App ID：主 Bundle ID 后追加 .cloudsync。helper 是独立的嵌套 Mac app，由它调用 CloudKit。
3. 为 helper 开启 iCloud / CloudKit capability，创建 iCloud Container，并关联该容器。当前 helper 使用主动拉取模式，应用运行期间定期同步；未来启用后台推送时，另配置对应推送 capability。
4. 下载该 helper App ID 的 Mac provisioning profile，确保其 entitlements 包含正确 application identifier、CloudKit 服务、容器列表与环境。开发使用 Apple Development 身份与开发 profile，并将参与联调的 Mac 注册为开发设备；直接分发使用对应 Developer ID 身份/profile。
5. 在 CloudKit Console 的 Development 环境配置数据类型；程序首次同步会为当前用户创建私有 custom zone ShuanWorkspace。数据类型为 ShuanRevision（payload: Asset）和 ShuanAsset（hash: String、bytes: Asset）。每个修改记录不可变，附件按摘要寻址，不使用 public database。
6. 本机准备证书与 profile 后，设置下表构建变量并运行 `npm run build:cloud` 或 `npm run package:mac`。不把 profile、证书、私钥或密码放入仓库。
7. 在两台使用相同 Apple Account 的 Mac 安装同一开发构建；设置中开启 iCloud，同步状态应从等待变成已同步。关闭同步后本机内容继续保留。
8. 验证开发环境数据模型后，在 CloudKit Console 将 schema 部署至 Production，再生成对应生产 profile/签名构建。两个环境的数据互相独立，不能把开发测试数据已存在当作生产同步证明。

| 构建变量 | 用途 |
| --- | --- |
| SHUAN_BUNDLE_ID | 自己注册的主应用标识，helper 自动追加 .cloudsync |
| SHUAN_ICLOUD_CONTAINER | 已关联的 iCloud Container ID，必须以 iCloud. 开头 |
| SHUAN_CLOUD_PROFILE | helper provisioning profile 的绝对路径 |
| SHUAN_CLOUD_IDENTITY | 用于签名 helper 的本机证书身份名称 |
| SHUAN_SIGN_IDENTITY | 用于签名主 Electron app 的身份；未提供则生成未签名开发包 |
| SHUAN_MAC_ARCH | arm64 或 x64；默认本机构架 |

构建脚本会校验 profile 与 helper App ID/容器一致，再签名 helper；主应用打包保留其单独的 CloudKit 权限。缺少必要变量会失败，不生成假成功的云端配置。未提供容器变量时生成离线开发配置。

主应用包内含 Node/DSH 运行资源，使用 Electron Node 子进程模式，因此保留 RunAsNode 能力；页面仍保持 sandbox、contextIsolation、关闭 nodeIntegration，不能调用通用 IPC。DSH 的 MCP 与桥使用本进程专用凭据，不对外公开内部通道。

## 真实双 Mac 验收

1. Mac A 导入一本 EPUB 和一本 PDF；Mac B 看到元数据与附件，离线仍能阅读，目录/批注锚点一致。
2. 两台断网，分别修改同一本书的标题与进度，联网后两项都保留。
3. 同时编辑同条笔记，显示两个版本；选择版本时出现替换确认，另一台最终一致。
4. A 删除书籍，B 离线修改旧记录，联网后书籍不复活。
5. 两端新增同一会话的不同事件，历史按唯一 ID 合并；已应用建议不会重复执行。
6. 阅读到后半部后返回前文，另一端记录最近段落，但最远进度不回退；不同字体/窗口下按段落恢复。
7. 同步过程中断网/关闭，重启继续上传；部分保存与重复下载不产生重复记录。
8. 注销或切换 Apple Account，暂停同步且保留本机内容；旧书库不会自动上传到新账号。
9. 容量不足、限流或服务不可用时显示失败状态，离线保存与完整导出仍可用。

## 正式分发

当前仓库交付的是本地开发构建。对外分发前需使用 Developer ID 签名完整 app、完成 Apple notarization 并 staple ticket。可用 Xcode 的 notarytool 处理公证，凭据从发布环境提供。不要把未签名开发包当作已公证发行版。

arm64 构建已在本机验证；Intel 构建需在对应架构环境编译、打包并验证。长期修改记录与附件目前保留，不自动压缩历史；同步协调器每批最多提交 200 条修改/附件，后续批次继续上传。批注并发版本保留于历史，界面确认只是选择当前版本。

官方参考：[CloudKit](https://developer.apple.com/documentation/cloudkit)、[CKSyncEngine](https://developer.apple.com/documentation/cloudkit/cksyncengine-5sie5)、[启用 CloudKit](https://developer.apple.com/documentation/cloudkit/enabling-cloudkit-in-your-app)、[注册开发 Mac](https://help.apple.com/xcode/mac/current/en.lproj/dev295cc0fae.html)、[Developer ID](https://developer.apple.com/developer-id/)、[Electron Distribution](https://www.electronjs.org/docs/latest/tutorial/distribution-overview)。

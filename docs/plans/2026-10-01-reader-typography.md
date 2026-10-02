# 阅读排版与自托管字体 Implementation Plan

**Goal:** 微信读书风格的统一排版，黑体/宋体/霞鹜/系统字体选择，保留内容层次与阅读定位。
**Architecture:** 平台偏好增加字体及行距，阅读状态保存并通过 CSS 变量应用；字体同源按需加载。导入器只提取可信的排版语义，禁止执行 EPUB 样式或脚本；原书通过原文件重新提取语义并按原段落标识合并，保持文本、批注、目录不变。
**Tech Stack:** React、CSS Modules、FontFace、原始 OTF/TTF、现有 EPUB 导入器与 Playwright。

## 已批准设计
- 默认黑体、19px、1.8 倍行距、单栏横向翻页，较紧凑段距。
- 排版面板集中选择字体、字号、行距、正文宽度，浏览器保存偏好。
- 自托管开源黑体、宋体及本机霞鹜文楷屏幕版；保留授权，字体按需加载，失败有备用字体与可操作提示。
- 章标题、小标题、题记/居中段落、引用、图片和图注使用不同层次，不推测普通短句为标题。
- 字体加载、切换及行距调整后恢复阅读段落；PDF 保持现有查看器。

## 执行步骤
1. 收集开源字体及许可证，在 public/fonts 保存无子集化 原始 OTF/TTF，记录来源；不改动字体文件。
2. 修改 src/platform/prefs.ts 与 src/modules/reading/state.tsx：受限字体/行距枚举，兼容旧偏好。
3. 添加 reading/reader/TypographyPanel.tsx 与 CSS Module；通过 FontFace 按需加载，分页增加字体与行距依赖。
4. 修改 platform/content.ts 与 library/importers/epub.ts：提取有限语义而非执行原样式；library 端口提供已有书籍只读语义恢复。
5. 用《真需求》原文件在隔离环境验证：段落 ID/文本/目录/图片保留，居中段落及标题恢复。
6. 扩展 reader-verify.mjs：字体加载、四种选择、行距、刷新记忆、加载失败、位置保持；必要时增加 importer 案例。
7. 同步架构页、README 与产品时间线；运行 check、build、verify:nav、verify:epub、verify:translate、verify:web 和 verify:web:runtime。

不修改主人数据库或用户安装字体；运行测试使用独立浏览器与临时书籍副本。

## 实施记录

字体采用原始 OTF/TTF，不转换或子集化；总计约 34.3 MiB，许可和校验值在 public/fonts/README.md。增加 typography-epub-verify.mjs，自启服务验证语义恢复、脚本隔离、旧书 ID/文本保持、字体失败重试及窄屏分页；verify:epub 统一运行。字体与行距回归并入 verify:nav。

修正多次分页恢复逐步换锚点的问题：程序重排与用户翻页分开记录位置，译文多批入场仍保持原段落。

## 验收结果

- check、build、verify:nav、verify:translate、verify:web、verify:web:runtime 通过。
- 排版 EPUB 验收通过：字体失败与重试、旧书原文/锚点不变、语义恢复、窄屏不溢出。
- 《真需求》副本：5174 个块原文与 ID 保持、800 个块恢复层次、48/48 张图命中；不修改主人数据库。
- 额外目录完整性校验未通过：原 NCX 为 191 条，导出 187 条；修改前的导入器也得到相同结果。前四个链接 index_split_003.html、index_split_006.html、index_split_009.html、index_split_011.html 在 ZIP 与 OPF 中均不存在。保留此失败，不放宽验收、不为坏链接编造跳转目标。

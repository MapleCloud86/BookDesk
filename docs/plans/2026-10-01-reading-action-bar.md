# Reading Action Bar Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 将阅读页顶部两排操作合并，直接采用 Spectrum UI 官方 expandable-action-bar。

**Architecture:** 官方 registry 源码及手势 hooks 落在 platform/ui，保留 Motion 与触屏交互；样式改为 CSS Modules 与书案令牌。reading 内部 slot context 将阅读器操作渲染到 TopBar，排版与模式弹窗由阅读器管理，字体和翻译状态继续显示。

**Tech Stack:** React 18、TypeScript、Motion、Radix Popover、CSS Modules、Playwright。

---

### Task 1: 验收先行
- 修改 scripts/reader-verify.mjs、scripts/nav-verify.mjs：验证单一顶栏、图标可访问名称、hover/focus 展开、关闭收拢、正文几何不变；独立触屏上下文验证首次展开、再次执行与窄屏可达。
- 运行 npm run verify:nav，预期因缺少阅读操作工具栏而失败。

### Task 2: 引入官方源组件
- 保存来源、Apache 2.0 许可证与未修改的 registry 快照到 vendor/spectrum-ui。
- 手动安装 registry 源码到 src/platform/ui/expandable-action-bar/，重写内部路径与 CSS Modules，保留手势状态与 Motion。
- 新增可访问名称、按下状态、按钮 ref；修复键盘激活强制失焦与 focus 期间鼠标离开收拢。
- 安装 motion 依赖，不执行 shadcn init，不覆盖已有组件。

### Task 3: 合并阅读操作
- 创建 reading/ToolbarSlot.tsx 与 reader/ReadingActions.tsx，更新 ReadingView、TopBar、ReaderView 与 TypographyPanel。
- 顶栏保留品牌、书名与一个操作组，删除正文上方第二排工具条；所有八项操作移入组内。
- 排版与模式 Popover 使用按钮锚点；弹窗打开时保持工具条展开，Escape 关闭并恢复触发按钮焦点。
- 窄屏用内部横向滚动保持每项操作可达，状态行不改变正文高度。

### Task 4: 文档和交付验证
- 更新 README、docs/产品演进与现状.md 时间线与 src/app/architecture/data.ts。
- 运行 npm run check、npm run build、npm run verify:nav、npm run verify:translate，git diff --check。
- 不自动提交已有未提交工作；如验证失败先修复，不绕过规则。

## 用户纠正（同日）

仅收拢正文顶部模式 / 排版 / 双语，图标组位于正文左上角。目录、搜索、主题、侧栏恢复整页顶栏原位；专注阅读恢复正文顶部右侧。取消 slot context 与 portal，不再合并两排；验收断言三项分组及其所在位置。

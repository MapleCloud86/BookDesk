# PDF 统一阅读 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 文字型 PDF 默认进入书案阅读器，保留原版、原页映射与转换缓存。

**Architecture:** 书库模块按需用 PDF.js 抽取正文，衍生结果带版本与原文件摘要，随现有书库快照保存。阅读模块复用 EPUB 的字体、分页、目录、双语与批注；原版仍使用浏览器 PDF 查看器，切换期间保持阅读器挂载与位置。每个正文块携带原页，无法可靠重排的页明确提示查看原页。

**Tech Stack:** React、TypeScript、PDF.js（本站 worker / CMap / 字体资源）、现有 IndexedDB / 主人 SQLite 快照。

---

### Task 1: 抽取与缓存验收
- Create: `scripts/pdf-verify.mjs`，自启 Vite 与隔离浏览器；真实小 PDF 验证换行合并、标题、页眉页脚、页码、刷新缓存与原版切换；构造复杂多栏 / 扫描 / 损坏文件验证回退。
- 先运行，确认现有 PDF 只能原版，缺少阅读正文。

### Task 2: 书库 PDF 衍生正文
- Create: `src/modules/library/importers/pdfReading.ts`、`pdfLayout.ts`。
- Modify: `types.ts`、`reducer.ts`、`index.ts`、`src/platform/content.ts`。
- 摘要验证缓存；解析在 worker，逐页反馈进度；按坐标恢复行与段，清重复边栏，保守识别标题，复杂页保持原版入口。原文件不覆写；稳定段落 ID；保存动作检查文件仍相同。
- Modify: `vite.config.ts`，开发与构建均由本站提供 PDF.js 辅助资源。

### Task 3: 阅读版与原版
- Create: `src/modules/reading/PdfReading.tsx`、`PdfContext.tsx` 与 CSS Module。
- Modify: `ReadingView.tsx`、`TopBar.tsx`、`reader/ReaderView.tsx`。
- 首次显示原版并反馈转换进度，完成后默认阅读版；用户主动选择原版时不强制跳转。原页入口打开对应 PDF 页，返回阅读版保持批注、排版与阅读位置。
- 扫描 / 不可靠文本不展示假正文；错误提供重试和原版。

### Task 4: 文档与交付
- 同步 README、架构地形图、产品时间线，技术栈数量新增一条。
- 跑 `npm run check`、`npm run build`、`npm run verify:nav`、`npm run verify:epub`、`npm run verify:pdf`、`npm run verify:web`、`npm run verify:web:runtime`、`git diff --check`。
- 本轮在已有开发分支继续，保留前序未提交改动；不自动提交或推送。

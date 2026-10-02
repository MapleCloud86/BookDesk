/* 自启隔离前端，验证 EPUB 层次恢复和已入库书籍锚点；可传原书 JSON 副本。 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { zipSync, strToU8 } from 'fflate'
import { chromium } from 'playwright-core'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'

const listener = net.createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
await new Promise((resolve) => listener.close(resolve))
const service = spawn(process.execPath, [join(PROJECT_ROOT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: PROJECT_ROOT, stdio: 'ignore' })
const closed = once(service, 'close')
const url = `http://127.0.0.1:${port}/`
let browser
try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(url)).ok) break } catch { /* 等自行启动的服务 */ }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const cache = join(process.env.HOME, 'Library/Caches/ms-playwright')
  const chromiumRoot = join(cache, readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1))
  const platform = readdirSync(chromiumRoot).find((d) => d.startsWith('chrome-mac'))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || join(chromiumRoot, platform, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'), headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(url)
  const fixture = zipSync(Object.fromEntries(Object.entries({
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
    'book.opf': '<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>排版验证</dc:title></metadata><manifest><item id="c" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
    'layout.css': '.large { font-size: 2em; text-align: center; margin: 200pt; line-height: 131pt; } .dedication { text-align: center; } .small { font-size: .625em; text-align: right; }',
    'chapter.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="layout.css"/></head><body><p id="title" class="large">章标题</p><p id="epigraph" class="dedication">题记</p><p id="body">普通短句。</p><p id="caption" class="small">图注</p><script>window.epubExecuted=true</script></body></html>',
  }).map(([name, text]) => [name, strToU8(text)])))
  const checked = await page.evaluate(async (base64) => {
    const { epubImporter } = await import('/src/modules/library/importers/epub.ts')
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const imported = await epubImporter.import(new File([bytes], 'fixture.epub'))
    return { blocks: imported.blocks, executed: Boolean(window.epubExecuted) }
  }, Buffer.from(fixture).toString('base64'))
  assert.equal(checked.executed, false)
  assert.equal(checked.blocks.length, 4)
  assert.deepEqual(checked.blocks[0].presentation, { align: 'center', role: 'title' })
  assert.equal(checked.blocks[1].presentation.align, 'center')
  assert.equal(checked.blocks[2].presentation, undefined, '普通短句不猜测为标题')
  assert.equal(checked.blocks[3].presentation.role, 'caption')
  const matching = await page.evaluate(async () => {
    const { presentationReader } = await import('/src/modules/library/importers/presentation.ts')
    const doc = new DOMParser().parseFromString(`<body>${'<p class="chosen">正文</p>'.repeat(300)}</body>`, 'text/html')
    const css = Array.from({ length: 1000 }, (_, i) => `.unused${i} { text-align: right; }`).join('\n') + '\n.chosen { text-align: center; }'
    const read = presentationReader(css, doc)
    let matches = 0
    const nativeMatches = Element.prototype.matches
    Element.prototype.matches = function (...args) { matches += 1; return nativeMatches.apply(this, args) }
    try {
      const presentations = [...doc.querySelectorAll('p')].map((el) => read(el, el.textContent))
      return { matches, presentations }
    } finally { Element.prototype.matches = nativeMatches }
  })
  assert.equal(matching.matches, 0, '章节规则一次匹配，不让每个段落重复遍历 CSS')
  assert.ok(matching.presentations.every((p) => p.align === 'center'), '优化必须保留原有匹配语义')
  const cascade = await page.evaluate(async () => {
    const { presentationReader } = await import('/src/modules/library/importers/presentation.ts')
    const doc = new DOMParser().parseFromString('<body><section><p class="a b" style="text-align: right">标题</p><p class="a">正文</p></section></body>', 'text/html')
    const read = presentationReader('.a { text-align: center; font-size: 2em; } section > .b { font-size: 1em; } .a { font-weight: 700; } [broken { text-align: left; }', doc)
    return [...doc.querySelectorAll('p')].map((el) => read(el, el.textContent))
  })
  assert.deepEqual(cascade, [{ align: 'right' }, { align: 'center', role: 'title' }], '简单 class、复合选择器、规则覆盖、内联覆盖与畸形规则保留原行为')
  const quirks = await page.evaluate(async () => {
    const { presentationReader } = await import('/src/modules/library/importers/presentation.ts')
    const doc = new DOMParser().parseFromString('<p class="UPPER">正文</p>', 'text/html')
    const el = doc.querySelector('p')
    return { matches: el.matches('.upper'), presentation: presentationReader('.upper { text-align: center; }', doc)(el, el.textContent) }
  })
  assert.equal(quirks.presentation?.align === 'center', quirks.matches, 'HTML 兼容模式下的 class 大小写匹配仍由浏览器处理')
  const book = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : {
    id: 'verify-typography-epub', title: '排版验证', author: '验收', format: 'epub', category: 'uncategorized', tags: [], cover: { color: '#777', glyph: '书' }, addedAt: 1, progress: 0,
    fileData: `data:application/epub+zip;base64,${Buffer.from(fixture).toString('base64')}`,
    blocks: checked.blocks.map(({ presentation, ...block }) => block), outline: [],
  }
  const result = await page.evaluate(async (book) => {
    const { readingBlocks } = await import('/src/modules/library/index.ts')
    const start = performance.now()
    let matches = 0
    const nativeMatches = Element.prototype.matches
    Element.prototype.matches = function (...args) { matches += 1; return nativeMatches.apply(this, args) }
    const restored = await readingBlocks(book)
    Element.prototype.matches = nativeMatches
    console.log(`阅读排版准备 ${Math.round(performance.now() - start)} ms，CSS 选择器匹配 ${matches} 次`)
    const preparationMs = performance.now() - start
    const { saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    await saveLibrarySnapshot({ books: [book], categories: [{ id: 'uncategorized', name: '未分类' }], annotations: [], view: 'table' })
    return { preparationMs, matches, blocks: restored.map((b) => ({ id: b.id, text: 'text' in b ? b.text : null })), restored: restored.filter((b) => b.presentation).length }
  }, book)
  console.log(`准备排版测量：${Math.round(result.preparationMs)} ms，CSS 匹配 ${result.matches} 次`)
  assert.deepEqual(result.blocks, book.blocks.map((b) => ({ id: b.id, text: 'text' in b ? b.text : null })), '恢复层次不得修改正文或锚点')
  assert.ok(result.restored > 0)
  await page.goto(`${url}#/read/${book.id}`)
  await page.reload()
  await page.locator('[data-reader-viewport]').waitFor()
  await page.waitForFunction(() => document.querySelector('[data-font-status]')?.dataset.fontStatus === 'ready')
  const layout = await page.locator('article').evaluate((el) => {
    const center = el.querySelector('[data-align="center"]')
    const title = el.querySelector('[data-role="title"]')
    return { align: center && getComputedStyle(center).textAlign, indent: center && getComputedStyle(center).textIndent, titleMargin: title && parseFloat(getComputedStyle(title).marginTop), fontSize: parseFloat(getComputedStyle(el).fontSize) }
  })
  assert.equal(layout.align, 'center')
  assert.equal(layout.indent, '0px')
  assert.ok(layout.titleMargin < 100, '忽略原书巨大边距')
  assert.equal(layout.fontSize, 19)
  await page.screenshot({ path: join(tmpdir(), 'shuan-typography-epub.png') })
  await page.getByRole('button', { name: '专注阅读', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(500)
  assert.ok(await page.locator('[data-reader-viewport]').evaluate((el) => el.scrollHeight <= el.clientHeight + 1), '窄屏横向模式不得纵向溢出')
  await page.screenshot({ path: join(tmpdir(), 'shuan-typography-mobile.png') })
  assert.deepEqual(errors, [])
  console.log(`✓ EPUB 排版语义、脚本隔离、已有 ${book.blocks.length} 块原文及锚点保持、${result.restored} 块层次恢复、窄屏与字体排版`)

  // 独立上下文验证字体下载失败与重试，不借用前面已加载的 FontFace。
  const failedContext = await browser.newContext()
  const failurePage = await failedContext.newPage()
  let denyFont = true
  let attempts = 0
  await failurePage.route('**/fonts/SourceHanSansCN-Regular.otf', (route) => { attempts += 1; return denyFont ? route.abort() : route.continue() })
  await failurePage.goto(`${url}#/read/doc-paper`)
  await failurePage.getByRole('button', { name: '字体加载失败 · 重试', exact: true }).waitFor()
  await failurePage.getByRole('button', { name: '字体加载失败 · 重试', exact: true }).focus()
  denyFont = false
  await failurePage.keyboard.press('Enter')
  await failurePage.waitForFunction(() => document.querySelector('[data-font-status]')?.dataset.fontStatus === 'ready')
  assert.ok(attempts >= 2, '重试确实重新请求字体')
  console.log('✓ 字体加载失败继续显示正文，重试恢复自托管字体')
} finally {
  await browser?.close()
  service.kill('SIGTERM')
  const timer = setTimeout(() => service.kill('SIGKILL'), 8000)
  await closed
  clearTimeout(timer)
}

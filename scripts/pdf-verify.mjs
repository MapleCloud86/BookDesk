import { pdfFixture } from './pdf-fixture.mjs'
const pages = Array.from({ length: 4 }, (_, i) => [
  ['Repeated book header', 50, 780, 8], [`Chapter ${i + 1}`, 50, 720, 18],
  ...Array.from({ length: 24 }, (_, j) => [`A readable PDF paragraph ${i}-${j} with selectable text and a regular reading order.`, 50, 680 - j * 18]),
  [String(i + 1), 290, 20, 8],
])
const source = pdfFixture(pages)
/* 自启隔离服务；真实 PDF 抽取、缓存、分页、原版和错误回退验收。 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { chromium } from 'playwright-core'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'

async function waitStarted(promise) {
  let timer
  try {
    await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('PDF worker 未开始加载')), 30000) })])
  } finally { clearTimeout(timer) }
}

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
  const book = { id: 'verify-pdf', title: 'PDF阅读验证', author: '验收', format: 'pdf', category: 'uncategorized', tags: [], cover: { color: '#777', glyph: '书' }, addedAt: 1, progress: 0, fileData: `data:application/pdf;base64,${source}` }
  await page.evaluate(async (book) => {
    const { saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    await saveLibrarySnapshot({ books: [book], categories: [{ id: 'uncategorized', name: '未分类' }], annotations: [], view: 'table' })
  }, book)
  await page.goto(`${url}#/library`)
  await page.reload()
  await page.getByText(book.title, { exact: true }).first().click()
  let releaseWorker
  const workerGate = new Promise((resolve) => { releaseWorker = resolve })
  let workerStarted
  const started = new Promise((resolve) => { workerStarted = resolve })
  await page.route('**/pdf.worker*.mjs*', async (route) => { workerStarted(); await workerGate; await route.continue() })
  await page.getByRole('button', { name: '开始阅读', exact: true }).click()
  try {
    await waitStarted(started)
    assert.equal(await page.evaluate(() => location.hash), '#/library', 'PDF 转换完成前地址保留在图书馆')
    assert.equal(await page.locator('iframe').count(), 0, '准备阶段不打开原版 PDF')
    await page.getByRole('dialog', { name: '准备 PDF 阅读', exact: true }).waitFor()
    assert.equal(await page.locator('[data-reader-viewport]').count(), 0)
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('dialog', { name: '准备 PDF 阅读', exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => location.hash), '#/library', '取消转换不离开图书馆')
  } finally { releaseWorker() }
  await page.waitForTimeout(500)
  assert.equal(await page.evaluate(() => location.hash), '#/library', '取消后 worker 完成也不跳转')
  assert.equal(await page.locator('iframe').count(), 0)
  await page.unroute('**/pdf.worker*.mjs*')
  let releaseSecondWorker
  const secondWorkerGate = new Promise((resolve) => { releaseSecondWorker = resolve })
  let secondWorkerStarted
  const secondStarted = new Promise((resolve) => { secondWorkerStarted = resolve })
  await page.route('**/pdf.worker*.mjs*', async (route) => { secondWorkerStarted(); await secondWorkerGate; await route.continue() })
  await page.getByRole('button', { name: '开始阅读', exact: true }).click()
  try {
    await waitStarted(secondStarted)
    await page.evaluate(() => { location.hash = '#/notes' })
    await page.getByRole('dialog', { name: '准备 PDF 阅读', exact: true }).waitFor({ state: 'hidden' })
  } finally { releaseSecondWorker() }
  await page.waitForTimeout(500)
  assert.equal(await page.evaluate(() => location.hash), '#/notes', '另行导航后转换完成不覆盖用户选择')
  await page.unroute('**/pdf.worker*.mjs*')
  await page.evaluate(() => { location.hash = '#/library' })
  await page.getByRole('button', { name: '开始阅读', exact: true }).click()
  await page.locator('[data-reader-viewport]').waitFor({ timeout: 30000 })
  await page.unroute('**/pdf.worker*.mjs*')
  assert.equal(await page.evaluate(() => location.hash), '#/read/verify-pdf', '转换完成后才进入阅读页')
  assert.equal(await page.locator('iframe').count(), 0, '成功后直接进入阅读版，无原版闪现')
  assert.equal(await page.locator('[data-reader-viewport]').count(), 1, '文字 PDF 默认进入统一阅读器')
  await page.waitForFunction(() => document.querySelector('[data-font-status]')?.dataset.fontStatus === 'ready')
  const viewport = page.locator('[data-reader-viewport]')
  assert.equal(await viewport.getAttribute('data-mode'), 'paged')
  const saved = await page.evaluate(async () => {
    const { loadLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    for (let i = 0; i < 40; i++) {
      const snapshot = await loadLibrarySnapshot()
      if (snapshot.books[0].pdfReading) return snapshot.books[0]
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  })
  assert.equal(saved.pdfReading.pageCount, 4)
  assert.equal(saved.pdfReading.sourceHash.length, 64)
  assert.deepEqual(saved.pdfReading.unsupportedPages, [])
  assert.equal(saved.blocks.filter((block) => block.type === 'heading').length, 4)
  assert.ok(saved.blocks.every((block) => block.sourcePage >= 1 && block.sourcePage <= 4))
  assert.ok(saved.blocks.every((block) => !block.text.includes('Repeated book header')))
  assert.ok(saved.blocks.every((block) => !/^[1-4]$/.test(block.text)), '清理原页底部页码')
  await page.getByRole('button', { name: '专注阅读', exact: true }).click()
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  const before = await viewport.getAttribute('data-page')
  assert.ok(Number(before) > 0)
  await page.getByRole('button', { name: '查看 PDF 原版', exact: true }).click()
  await page.getByRole('button', { name: '返回阅读版', exact: true }).waitFor()
  const sourcePage = Number(await page.getByLabel('PDF 原页码').inputValue())
  assert.ok(sourcePage >= 1 && sourcePage <= 4)
  assert.ok((await page.locator('iframe').getAttribute('src')).endsWith(`#page=${sourcePage}`))
  await page.keyboard.press('ArrowRight')
  assert.equal(await viewport.getAttribute('data-page'), before, '原版覆盖期间快捷键不翻动隐藏正文')
  await page.getByRole('button', { name: '返回阅读版', exact: true }).click()
  assert.equal(await viewport.getAttribute('data-page'), before, '返回阅读版保留位置')
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: '查看原页 1', exact: true }).click()
  assert.equal(await page.getByLabel('PDF 原页码').inputValue(), '1')
  await page.getByRole('button', { name: '返回阅读版', exact: true }).click()
  await viewport.focus()
  await page.keyboard.press('Home')
  await page.locator('[data-block-id="pdf-p1-b1"]').evaluate((element) => {
    const text = element.querySelector('span')?.firstChild || element.firstChild
    const range = document.createRange()
    range.setStart(text, 0); range.setEnd(text, 12)
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range)
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await page.getByTitle('朱批划线').click()
  assert.equal(await page.locator('mark[data-ann-id]').count(), 1)
  assert.ok(await page.evaluate(async () => {
    const { loadLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    for (let i = 0; i < 50; i++) {
      if ((await loadLibrarySnapshot()).annotations.length === 1) return true
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return false
  }), 'annotation persisted before reload')
  let workerRequests = 0
  page.on('request', (request) => { if (request.url().includes('pdf.worker')) workerRequests++ })
  await page.reload()
  await viewport.waitFor()
  await page.locator('mark[data-ann-id]').waitFor({ state: 'attached' })
  assert.equal(workerRequests, 0, '刷新复用持久化缓存，不启动 PDF 转换 worker')
  await page.screenshot({ path: join(tmpdir(), 'bookdesk-pdf-reading.png') })
  await page.getByRole('button', { name: '专注阅读', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  assert.ok(await viewport.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'PDF 阅读版窄屏仍使用横向分页')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: join(tmpdir(), 'bookdesk-pdf-reading-mobile.png') })
  const layout = await page.evaluate(async () => {
    const { pdfPageLines, pdfPagesToBlocks } = await import('/src/modules/library/importers/pdfLayout.ts')
    const item = (str, x, y, width = 450, height = 12) => ({ str, transform: [height, 0, 0, height, x, y], width, height })
    const plain = pdfPageLines(1, 600, 800, [item('Chapter', 50, 720, 100, 20), item('This is a para-', 50, 680), item('graph continuing on another line', 50, 662), item('and it ends here.', 50, 644, 300), item('新的中文段落', 50, 600), item('在下一行继续。', 50, 582)])
    const complex = pdfPageLines(2, 600, 800, Array.from({ length: 5 }, (_, i) => [item('left column', 50, 680 - i * 18, 180), item('right column', 350, 680 - i * 18, 180)]).flat())
    const staggered = pdfPageLines(3, 600, 800, Array.from({ length: 5 }, (_, i) => [item('left column', 50, 680 - i * 18, 180), item('right column', 350, 675 - i * 18, 180)]).flat())
    const blank = pdfPageLines(4, 600, 800, [])
    const picture = pdfPageLines(5, 600, 800, [item('Image caption.', 50, 500)], true)
    return { plain: pdfPagesToBlocks([plain]), mixed: pdfPagesToBlocks([plain, complex, staggered, blank, picture]), blank: pdfPagesToBlocks([blank]), topTitles: pdfPagesToBlocks([1, 2, 3].map((page) => pdfPageLines(page, 600, 800, [item(`Chapter ${page}`, 50, 760, 150, 18), item('Regular body text.', 50, 680)]))) }
  })
  assert.ok(layout.plain.blocks.some((b) => b.text === 'This is a paragraph continuing on another line and it ends here.'))
  assert.ok(layout.plain.blocks.some((b) => b.text === '新的中文段落在下一行继续。'))
  assert.deepEqual(layout.mixed.unsupportedPages, [2, 3, 4])
  assert.ok(layout.mixed.blocks.some((b) => b.id === 'pdf-p5-visual'))
  assert.deepEqual(layout.blank.blocks, [])
  assert.equal(layout.topTitles.blocks.filter((block) => block.text.startsWith('Chapter')).length, 3, 'distinct chapter titles at top must be kept')
  const anchored = await page.evaluate(async () => {
    const { pdfPageLines, pdfPagesToBlocks } = await import('/src/modules/library/importers/pdfLayout.ts')
    const rows = ['The paragraph spans', 'an illustration', 'and continues below.'].map((str, i) => ({ str, transform: [12, 0, 0, 12, 50, 650 - i * 18], width: 450, height: 12 }))
    const page = pdfPageLines(1, 600, 800, rows)
    const original = pdfPagesToBlocks([page]).blocks
    const illustrated = pdfPagesToBlocks([{ ...page, figures: [{ image: 'data:image/png;base64,fixture', top: 640 }] }]).blocks
    return { original, illustrated: illustrated.filter((block) => block.type !== 'figure') }
  })
  assert.deepEqual(anchored.illustrated, anchored.original, '补插图不拆分已有段落，保留文字与批注锚点')
  const imported = await page.evaluate(async ({ book, source }) => {
    const { bootImporters, createBookFromFile } = await import('/src/modules/library/importers/index.ts')
    bootImporters()
    const bytes = Uint8Array.from(atob(source), (char) => char.charCodeAt(0))
    const progress = []
    const value = await createBookFromFile(new File([bytes], '封面与初始转换.pdf', { type: 'application/pdf' }), { onProgress: (page, total) => progress.push([page, total]) })
    const image = new Image(); image.src = value.cover.image || ''
    if (value.cover.image) await image.decode()
    return { value, progress, dimensions: [image.naturalWidth, image.naturalHeight] }
  }, { book, source: pdfFixture([[['First page cover.', 50, 720]], [['Second page body.', 50, 680]]]) })
  assert.ok(imported.value.cover.image?.startsWith('data:image/'), '默认用 PDF 第一整页生成封面，纯文字首页也生成')
  assert.ok(Math.abs(imported.dimensions[0] / imported.dimensions[1] - .75) < .01, '封面保持第一整页比例')
  assert.ok(imported.value.pdfReading && imported.value.blocks.some((block) => block.text === 'Second page body.'), '导入完成时首次转换已经完成')
  assert.deepEqual(imported.progress.at(-1), [2, 2], '导入阶段报告全文转换进度')
  const coverUpgrade = await page.evaluate(async (book) => {
    const { preparePdfReading } = await import('/src/modules/library/importers/pdfReading.ts')
    const { reducer } = await import('/src/modules/library/reducer.ts')
    const old = { ...book, cover: { ...book.cover, image: undefined }, pdfReading: { ...book.pdfReading, version: 2 } }
    const progress = []
    const value = await preparePdfReading(old, (page, total) => progress.push([page, total]))
    const customized = { ...old, cover: { ...old.cover, image: 'data:image/png;base64,custom-cover' } }
    const after = reducer({ books: [customized] }, { type: 'cache-pdf-reading', id: old.id, source: old.fileData, result: value })
    return { sameBlocks: value.blocks === old.blocks, sameOutline: value.outline === old.outline, cover: Boolean(value.coverImage), progress, custom: after.books[0].cover.image }
  }, imported.value)
  assert.ok(coverUpgrade.sameBlocks && coverUpgrade.sameOutline && coverUpgrade.cover, '已有含图缓存只补封面，原文与目录复用')
  assert.equal(coverUpgrade.progress.length, 1, '升级封面只处理第一页')
  assert.equal(coverUpgrade.custom, 'data:image/png;base64,custom-cover', '默认封面不替换已有封面')
  const invalidImport = await page.evaluate(async () => {
    const { createBookFromFile } = await import('/src/modules/library/importers/index.ts')
    const warnings = []
    const book = await createBookFromFile(new File(['invalid PDF'], '损坏.pdf', { type: 'application/pdf' }), { onWarning: (warning) => warnings.push(warning) })
    return { preserved: book.fileData.startsWith('data:application/pdf;base64,'), cached: Boolean(book.pdfReading), warnings }
  })
  assert.ok(invalidImport.preserved, '初始化失败仍保留已导入的原文件')
  assert.equal(invalidImport.cached, false)
  assert.equal(invalidImport.warnings.length, 1, '转换失败明确提示，不将导入显示为完全准备成功')
  const decorationSource = pdfFixture([[['Plain text page with layout decoration.', 50, 680]]], false, [], [
    { page: 1, commands: 'q 50 50 500 700 re W n 1 1 1 rg 0 0 600 800 re f 0 0 0 rg 100 650 15 1 re f 130 630 15 1 re f Q' },
  ])
  const decoration = await page.evaluate(async ({ book, source }) => {
    const { preparePdfReading } = await import('/src/modules/library/index.ts')
    const pdfjs = await import('/node_modules/.vite/deps/pdfjs-dist.js')
    const { default: workerUrl } = await import('/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const task = pdfjs.getDocument({ data: Uint8Array.from(atob(source), (char) => char.charCodeAt(0)) })
    const pdf = await task.promise
    const operators = await (await pdf.getPage(1)).getOperatorList()
    const paths = operators.fnArray.filter((op) => op === pdfjs.OPS.constructPath).length
    await task.destroy()
    const result = await preparePdfReading({ ...book, fileData: 'data:application/pdf;base64,' + source, pdfReading: undefined })
    return { paths, notices: result.blocks.filter((block) => block.id.endsWith('-visual')) }
  }, { book, source: decorationSource })
  assert.ok(decoration.paths > 3, '纯文字夹具包含裁剪、背景和两条细线，复现旧判定条件')
  assert.equal(decoration.notices.length, 0, '纯文字页的背景、裁剪和细线不提示含图形')

  const migrationSource = pdfFixture([
    [['Decorated plain text.', 50, 680]], [['Actual diagram.', 50, 680]],
    [['Extracted image.', 50, 680]], [['Image extraction failed in old cache.', 50, 680]],
  ], false, [
    { page: 3, x: 50, y: 400, width: 200, height: 100 },
    { page: 4, x: 50, y: 400, width: 200, height: 100 },
  ], [
    { page: 1, commands: 'q 50 50 500 700 re W n 1 1 1 rg 0 0 600 800 re f 0 0 0 rg 100 650 15 1 re f 130 630 15 1 re f Q' },
    { page: 2, commands: 'q 2 0 0 2 50 200 cm 0 0 60 50 re W n 0.2 0.4 0.8 rg 0 0 60 50 re f Q' },
  ])
  const migration = await page.evaluate(async ({ book, source }) => {
    const { preparePdfReading } = await import('/src/modules/library/index.ts')
    const fresh = await preparePdfReading({ ...book, fileData: 'data:application/pdf;base64,' + source, pdfReading: undefined })
    const notice = number => ({ id: 'pdf-p' + number + '-visual', type: 'paragraph', sourcePage: number, presentation: { role: 'caption' }, text: '第 ' + number + ' 原页含图像或图形，请查看原页以保留完整信息。' })
    const old = { ...book, fileData: 'data:application/pdf;base64,' + source, cover: { ...book.cover, image: fresh.coverImage },
      blocks: [...fresh.blocks.filter(block => block.id !== 'pdf-p4-fig0'), notice(1), notice(3), notice(4),
        { id: 'custom-visual', type: 'paragraph', sourcePage: 1, text: 'Preserve ordinary body text.' }],
      outline: fresh.outline, pdfReading: { ...fresh.metadata, version: 3 } }
    const progress = []
    const upgraded = await preparePdfReading(old, (page, total) => progress.push([page, total]))
    const kept = old.blocks.filter(block => !['pdf-p1-visual', 'pdf-p3-visual'].includes(block.id))
    const fast = await preparePdfReading({ ...old, blocks: upgraded.blocks, pdfReading: upgraded.metadata }, () => { throw new Error('有效缓存不重新解析') })
    return { freshNotices: fresh.blocks.filter(block => block.id.endsWith('-visual')).map(block => block.id),
      notices: upgraded.blocks.filter(block => block.presentation?.role === 'caption').map(block => block.id),
      intact: kept.length === upgraded.blocks.length && kept.every((block, index) => block === upgraded.blocks[index]),
      sameOutline: upgraded.outline === old.outline, sameCover: upgraded.coverImage === old.cover.image,
      version: upgraded.metadata.version, fast: fast.blocks === upgraded.blocks, progress }
  }, { book, source: migrationSource })
  assert.deepEqual(migration.freshNotices, ['pdf-p2-visual'], '单个有实际尺寸、位于独立裁剪区的矢量图仍保留原页提示')
  assert.deepEqual(migration.notices, ['pdf-p2-visual', 'pdf-p4-visual'], '旧缓存仅去除误报，真实图形和提取失败的图片继续提示')
  assert.ok(migration.intact && migration.sameOutline && migration.sameCover, '复核不修改原文、插图、目录或封面')
  assert.equal(migration.version, 4)
  assert.ok(migration.fast, '升级后直接复用缓存')
  assert.deepEqual(migration.progress.at(-1), [4, 4], '只检查有旧提示的页面')

  const transformedSource = pdfFixture([[['Transformed illustrations.', 50, 720]]], false, [
    { page: 1, x: 50, y: 400, width: 240, height: 160, clip: [50, 400, 120, 160] },
    { page: 1, matrix: [0, 240, -160, 0, 500, 100] },
  ])
  const dimensions = await page.evaluate(async ({ book, source }) => {
    const { preparePdfReading } = await import('/src/modules/library/index.ts')
    const result = await preparePdfReading({ ...book, fileData: `data:application/pdf;base64,${source}` })
    return await Promise.all(result.blocks.filter((block) => block.type === 'figure').map(async (block) => {
      const image = new Image(); image.src = block.image; await image.decode()
      return image.naturalWidth / image.naturalHeight
    }))
  }, { book, source: transformedSource })
  assert.equal(dimensions.length, 2, '同一页的两张插图分别保留')
  assert.ok(Math.abs(dimensions[0] - .75) < .08, '保留 PDF 的图片裁剪，不重新露出隐藏区域')
  assert.ok(Math.abs(dimensions[1] - 2 / 3) < .08, '保留图片旋转后的方向与比例')
  await page.setViewportSize({ width: 1440, height: 900 })
  const illustratedSource = pdfFixture([
    [['Before illustration.', 50, 720], ['After illustration.', 50, 280]],
    [],
  ], false, [
    { page: 1, x: 50, y: 400, width: 240, height: 160 },
    { page: 2, x: 50, y: 400, width: 240, height: 160 },
  ])
  const illustrated = await page.evaluate(async ({ book, source }) => {
    const { preparePdfReading } = await import('/src/modules/library/index.ts')
    const sourceBook = { ...book, fileData: `data:application/pdf;base64,${source}` }
    const old = await preparePdfReading(sourceBook)
    const textCache = { ...sourceBook, blocks: old.blocks.filter((block) => block.type !== 'figure'), outline: old.outline, pdfReading: { ...old.metadata, version: 1 } }
    return await preparePdfReading(textCache)
  }, { book, source: illustratedSource })
  const figures = illustrated.blocks.filter((block) => block.type === 'figure')
  assert.equal(figures.length, 2, '阅读版保留正文插图与独立图片页')
  assert.ok(figures.every((figure) => /^data:image\//.test(figure.image)), '图片可随书库持久保存')
  assert.deepEqual(figures.map((figure) => figure.sourcePage), [1, 2])
  assert.deepEqual(illustrated.blocks.filter((block) => block.sourcePage === 1).map((block) => block.type), ['paragraph', 'figure', 'paragraph'], '插图按原文位置出现')
  assert.ok(illustrated.metadata.version > 1, '旧文字缓存自动升级')
  await page.evaluate(async ({ book, source, illustrated }) => {
    const { saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    await saveLibrarySnapshot({ books: [{ ...book, id: 'illustrated', fileData: `data:application/pdf;base64,${source}`, blocks: illustrated.blocks, outline: illustrated.outline, pdfReading: illustrated.metadata }], categories: [{ id: 'uncategorized', name: '未分类' }], annotations: [], view: 'table' })
  }, { book, source: illustratedSource, illustrated })
  await page.goto(`${url}#/read/illustrated`)
  await page.reload()
  await page.locator('[data-reader-viewport]').waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('figure img')].length === 2 && [...document.querySelectorAll('figure img')].every((image) => image.complete && image.naturalWidth > 0))
  const pixels = await page.locator('figure img').first().evaluate((image) => {
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0)
    return [...ctx.getImageData(Math.floor(canvas.width / 4), Math.floor(canvas.height / 4), 1, 1).data]
  })
  assert.ok(pixels[0] > pixels[1] * 2 && pixels[0] > pixels[2] * 2, '显示真实插图像素，不是空白占位')
  const requestsBeforeRefresh = workerRequests
  await page.reload()
  await page.locator('[data-reader-viewport]').waitFor()
  assert.equal(await page.locator('figure img').count(), 2, '刷新保留插图')
  assert.equal(workerRequests, requestsBeforeRefresh, '含图缓存刷新不重新转换')
  await page.getByRole('button', { name: '专注阅读', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.querySelector('[data-font-status]')?.dataset.fontStatus === 'ready')
  assert.ok(await page.locator('[data-reader-viewport]').evaluate((el) => el.scrollHeight <= el.clientHeight + 1), '插图在窄屏分页内完整适配')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: join(tmpdir(), 'bookdesk-pdf-illustrated-mobile.png') })
  // 缓存必须校验原文件；旧文件的完成回调不能覆盖替换后的书籍。
  const guard = await page.evaluate(async ({ saved, source }) => {
    const { preparePdfReading } = await import('/src/modules/library/index.ts')
    const { reducer } = await import('/src/modules/library/reducer.ts')
    const changed = { ...saved, fileData: `data:application/pdf;base64,${source}` }
    const value = await preparePdfReading(changed)
    const state = { books: [changed] }
    const after = reducer(state, { type: 'cache-pdf-reading', id: saved.id, source: saved.fileData, result: { blocks: [], outline: [], metadata: saved.pdfReading } })
    return { pages: value.metadata.pageCount, hash: value.metadata.sourceHash, unchanged: after.books[0] === changed }
  }, { saved, source: pdfFixture([pages[0]]) })
  assert.equal(guard.pages, 1)
  assert.notEqual(guard.hash, saved.pdfReading.sourceHash)
  assert.ok(guard.unchanged)
  await page.setViewportSize({ width: 1440, height: 900 })
  // 独立书籍：扫描型空页与损坏 PDF 仍有原版、错误与重试入口。
  for (const [id, source, status] of [['blank', pdfFixture([[]]), '暂不适合重排'], ['broken', Buffer.from('invalid PDF').toString('base64'), 'PDF 文件无法解析']]) {
    await page.evaluate(async ({ book, id, source }) => {
      const { saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
      await saveLibrarySnapshot({ books: [{ ...book, id, fileData: `data:application/pdf;base64,${source}` }], categories: [{ id: 'uncategorized', name: '未分类' }], annotations: [], view: 'table' })
    }, { book, id, source })
    await page.goto(`${url}${id === 'broken' ? '#/library' : `#/read/${id}`}`)
    await page.reload()
    if (id === 'broken') {
      await page.getByText(book.title, { exact: true }).first().click()
      await page.getByRole('button', { name: '开始阅读', exact: true }).click()
    }
    await page.getByRole('status').filter({ hasText: status }).waitFor()
    assert.equal(await page.evaluate(() => location.hash), id === 'broken' ? '#/library' : `#/read/${id}`)
    assert.equal(await page.locator('iframe').count(), 0, '失败或无文字时等待用户选择，不自动打开原版')
    assert.equal(await page.locator('[data-reader-viewport]').count(), 0)
    if (id === 'blank') {
      await page.getByRole('button', { name: '取消', exact: true }).click()
      await page.waitForFunction(() => location.hash === '#/library')
      assert.equal(await page.locator('iframe').count(), 0, '取消直接链接的准备状态后返回图书馆')
      await page.goto(`${url}#/read/${id}`)
      await page.getByRole('status').filter({ hasText: status }).waitFor()
    }
    if (id === 'broken') {
      await page.getByText('查看失败原因', { exact: true }).click()
      assert.ok((await page.locator('details pre').textContent()).includes('Invalid PDF'), '保留底层失败原因')
      await page.getByRole('button', { name: '重试转换', exact: true }).click()
      await page.getByRole('status').filter({ hasText: status }).waitFor()
    }
    await page.getByRole('button', { name: '使用原版阅读', exact: true }).click()
    await page.locator('iframe').waitFor()
    assert.equal(await page.locator('[data-reader-viewport]').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('✓ 阅读前转换、取消及改道无跳转、失败显式原版、PDF 正文、插图顺序与真实像素、裁剪旋转、图片缓存升级、纯文字页图形误报与旧提示复核、首页封面、导入首次转换及失败保留、原页映射、横向翻页、批注、刷新缓存、窄屏、中文换行、两种多栏、扫描与损坏回退、原文件缓存校验')
  console.log('PDF 验收通过')
} finally {
  await browser?.close()
  service.kill('SIGTERM')
  await closed
}

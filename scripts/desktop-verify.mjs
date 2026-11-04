/* 真 Electron 窗口与专用数据目录：不复用个人书库、不请求模型。 */
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { zipSync, strToU8 } from 'fflate'
import { pdfFixture } from './pdf-fixture.mjs'
import { DesktopStore } from '../desktop/store.mjs'
const require = createRequire(import.meta.url)
const appRoot = new URL('..', import.meta.url).pathname
const root = mkdtempSync(join(tmpdir(), 'shuan-desktop-e2e-'))
const real = process.argv.includes('--real-runtime')
const env = { ...process.env, SHUAN_DESKTOP_DATA: root, SHUAN_DSH_STUB: real ? '' : '1' }
delete env.ELECTRON_RUN_AS_NODE
let app
const errors = []
async function poll(check, timeout = 45000) {
  const deadline = Date.now() + timeout
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error('桌面数据验收等待超时')
    await new Promise((done) => setTimeout(done, 100))
  }
}
async function launch() {
  const packaged = process.env.SHUAN_DESKTOP_EXECUTABLE
  const application = await electron.launch({ executablePath: packaged || require('electron'), args: packaged ? [] : [join(appRoot, 'desktop/main.cjs')], cwd: appRoot, env, timeout: 30_000 })
  const page = await application.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForFunction(() => Boolean(window.shuanDesktop))
  await page.getByText('新对话', { exact: true }).first().waitFor()
  return { application, page }
}
async function close(application) {
  const closed = application.waitForEvent('close', { timeout: 20_000 })
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
}
try {
  let launched = await launch(); app = launched.application; let page = launched.page
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  assert.equal(await page.evaluate(() => typeof window.shuanDesktop.invoke), 'undefined')
  const health = await page.evaluate(() => fetch('/bridge/health').then((value) => value.json()))
  assert.equal(health.api, 3); assert.equal(health.stub, !real)
  if (real) {
    const reply = await page.evaluate(async () => {
      await fetch('/bridge/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: 'sk-invalid-desktop-verification', model: 'deepseek-v4-flash' }) })
      return fetch('/bridge/api/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 'desktop-runtime-verify', prompt: '你好' }), signal: AbortSignal.timeout(45000) }).then((response) => response.json())
    })
    assert.match(reply.error, /AUTH|Authentication|api key.*invalid/i)
    assert.doesNotMatch(reply.error, /initialize.*超时/)
  }
  assert.equal(await page.evaluate(async () => (await window.shuanDesktop.storage.read('library')).value.books.length), 0)
  await page.evaluate(() => { window.location.hash = '#/settings' })
  await page.getByText('首次迁移到桌面书库（已有书籍或对话时拒绝导入）', { exact: false }).waitFor()
  const backupFile = join(root, 'migration.json')
  const values = { library: { books: [{ id: 'desktop-book', title: '桌面验收书', author: '测试作者', format: 'text', category: '', tags: [], cover: { color: '#333333', glyph: '验' }, progress: 0, addedAt: 1, blocks: [{ id: 'p1', type: 'paragraph', text: '测试正文。'.repeat(300) }] }], categories: [], annotations: [], view: 'card' }, sessions: [] }
  writeFileSync(backupFile, JSON.stringify({ app: 'shuan-workspace', version: 1, values }))
  const migrated = page.waitForEvent('load', { timeout: 30000 })
  await page.locator('label').filter({ hasText: '首次迁移到桌面书库' }).locator('input').setInputFiles(backupFile)
  await migrated
  await page.getByText('新对话', { exact: true }).first().waitFor()
  await poll(() => page.evaluate(async () => (await window.shuanDesktop.storage.read('library')).value.books.some((book) => book.id === 'desktop-book')))
  await page.evaluate(() => { window.location.hash = '#/library' })
  await page.getByText('桌面验收书', { exact: true }).first().waitFor()
  mkdirSync(join(appRoot, '.verify/desktop'), { recursive: true })
  await page.screenshot({ path: join(appRoot, '.verify/desktop/library.png') })
  await page.evaluate(() => localStorage.setItem('shuan.theme', 'ink'))
  await close(app); app = null
  launched = await launch(); app = launched.application; page = launched.page
  const stored = await page.evaluate(() => window.shuanDesktop.storage.export())
  assert.equal(await page.evaluate(() => localStorage.getItem('shuan.theme')), 'ink', '重启后应保留本机偏好')
  assert.equal(stored.library.books[0].title, '桌面验收书')
  const settings = await page.evaluate(() => window.shuanDesktop.sync.configure(true))
  assert.equal(settings.state, 'unavailable')
  assert.equal(stored.library.books[0].blocks[0].id, 'p1')
  await page.evaluate(async () => {
    const entry = await window.shuanDesktop.storage.read('library')
    entry.value.books[0].title = '关闭前保存'
    await window.shuanDesktop.storage.write('library', entry.value, entry.revision)
  })
  // A direct IPC change is deliberately followed by an unchanged renderer snapshot at close.
  await close(app); app = null
  launched = await launch(); app = launched.application; page = launched.page
  assert.equal((await page.evaluate(() => window.shuanDesktop.storage.read('library'))).value.books[0].title, '关闭前保存')
  await page.evaluate(() => { window.location.hash = '#/read/desktop-book' })
  const viewport = page.locator('[data-reader-viewport]')
  await viewport.waitFor()
  await page.waitForFunction(() => Number(document.querySelector('[data-reader-viewport]')?.getAttribute('data-pages')) > 1)
  await viewport.focus()
  await page.keyboard.press('End')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-reader-viewport]')
    return Number(el?.getAttribute('data-page')) === Number(el?.getAttribute('data-pages')) - 1
  })
  await close(app); app = null
  launched = await launch(); app = launched.application; page = launched.page
  const anchor = await page.evaluate(() => window.shuanDesktop.storage.read('reading-position:desktop-book'))
  assert.equal(anchor.value.id, 'p1')
  assert.ok(anchor.value.farthest > 0.5)
  await page.evaluate(() => { window.location.hash = '#/read/desktop-book' })
  await page.locator('[data-reader-viewport]').waitFor()
  await page.waitForFunction(() => Number(document.querySelector('[data-reader-viewport]')?.getAttribute('data-page')) > 0)
  // Installed resources must support real imports and PDF workers under the custom protocol.
  const pdfFile = join(root, 'Desktop PDF.pdf')
  writeFileSync(pdfFile, Buffer.from(pdfFixture([[['Desktop PDF reading content.', 50, 720, 16], ['A selectable paragraph for the installed reader.', 50, 680]]]), 'base64'))
  const epubFile = join(root, 'Desktop EPUB.epub')
  writeFileSync(epubFile, zipSync(Object.fromEntries(Object.entries({
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
    'book.opf': '<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Desktop EPUB</dc:title></metadata><manifest><item id="c" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
    'chapter.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>桌面 EPUB 正文。</p><script>window.epubExecuted=true</script></body></html>',
  }).map(([name, value]) => [name, strToU8(value)]))))
  await page.evaluate(() => { location.hash = '#/library' })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  const importer = page.getByRole('dialog', { name: '导入书籍', exact: true })
  await importer.locator('input[type=file]').setInputFiles([pdfFile, epubFile])
  await poll(() => page.evaluate(async () => {
    const library = (await window.shuanDesktop.storage.read('library')).value
    return library.books.some((book) => book.format === 'pdf' && book.blocks?.length) && library.books.some((book) => book.title === 'Desktop EPUB')
  }))
  await importer.getByRole('button', { name: '完成', exact: true }).click()
  const imported = await page.evaluate(() => window.shuanDesktop.storage.read('library'))
  const pdf = imported.value.books.find((book) => book.format === 'pdf')
  assert.ok(pdf.cover.image?.startsWith('data:image/'))
  assert.ok(pdf.blocks.some((block) => block.text?.includes('Desktop PDF reading content')))
  assert.equal(await page.evaluate(() => Boolean(window.epubExecuted)), false)
  await page.getByText(pdf.title, { exact: true }).first().click()
  await page.getByRole('button', { name: '开始阅读', exact: true }).click()
  await page.locator('[data-reader-viewport]').waitFor()
  await page.getByRole('button', { name: '查看 PDF 原版', exact: true }).click()
  await page.locator('iframe').waitFor()
  await close(app); app = null
  // Construct an actual concurrent note, then verify the installed confirmation and persistence.
  const local = new DesktopStore(root)
  const remote = new DesktopStore(mkdtempSync(join(tmpdir(), 'shuan-desktop-peer-')))
  try {
    let entry = local.read('library')
    entry.value.annotations.push({ id: 'desktop-note', documentId: 'desktop-book', blockId: 'p1', quote: '测试原文', note: '原笔记', color: 'accent', createdAt: 1 })
    local.write('library', entry.value, entry.revision)
    remote.receive(local.pending())
    for (const [store, text] of [[local, 'Mac A 笔记'], [remote, 'Mac B 笔记']]) {
      entry = store.read('library'); entry.value.annotations[0].note = text
      store.write('library', entry.value, entry.revision)
    }
    local.receive(remote.pending())
    assert.equal(local.conflicts().length, 1)
  } finally { local.close(); remote.close() }
  launched = await launch(); app = launched.application; page = launched.page
  await page.evaluate(() => { location.hash = '#/settings' })
  await page.getByText('这条笔记在多台 Mac 上同时修改', { exact: true }).waitFor()
  await page.getByRole('button', { name: '使用此版本', exact: true }).first().click()
  const confirmation = page.getByRole('dialog', { name: '替换这条笔记', exact: true })
  await confirmation.waitFor()
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '取消')
  await page.keyboard.press('Enter')
  await confirmation.waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.shuanDesktop.sync.status())).conflicts.length, 1)
  await page.getByRole('button', { name: '使用此版本', exact: true }).first().click()
  await confirmation.getByRole('button', { name: '替换笔记', exact: true }).click()
  await poll(() => page.evaluate(async () => (await window.shuanDesktop.sync.status()).conflicts.length === 0))
  await confirmation.waitFor({ state: 'hidden' })
  await page.screenshot({ path: join(appRoot, '.verify/desktop/settings.png') })
  assert.deepEqual(errors, [])
  await close(app); app = null
  const persisted = new DesktopStore(root)
  try {
    assert.deepEqual(persisted.conflicts(), [])
    assert.ok(['Mac A 笔记', 'Mac B 笔记'].includes(persisted.read('library').value.annotations[0].note))
    assert.equal(persisted.read('library').value.books.length, 3)
  } finally { persisted.close() }
  console.log(`✓ Electron：受限权限、专用桥、迁移、重启/退出保存、阅读锚点、EPUB/PDF 导入及原版、批注冲突与取消默认焦点、未配置 iCloud 状态；隔离目录 ${root}`)
} catch (error) {
  console.error(`桌面验收失败，隔离目录 ${root}`, error)
  throw error
} finally {
  // Failed navigation may destroy the close handshake; only this isolated test app is terminated.
  if (app) await app.evaluate(({ app }) => app.exit(1)).catch(() => {})
}

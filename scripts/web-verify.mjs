/* 自行启动 Web 服务与隔离浏览器；假 Key、真实桥 stub，不触碰个人数据。 */
import assert from 'node:assert/strict'
import { pdfFixture } from './pdf-fixture.mjs'
import { zipSync, strToU8 } from 'fflate'
import { chromium } from 'playwright-core'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import net from 'node:net'
const socket = net.createServer().listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const root = mkdtempSync(join(tmpdir(), 'shuan-web-verify-'))
const origin = `http://127.0.0.1:${port}`
const service = spawn(process.execPath, ['server/web-server.mjs'], {
  env: { ...process.env, SHUAN_WEB_PORT: String(port), SHUAN_WEB_ORIGIN: origin, SHUAN_WEB_DATA: root,
    SHUAN_DSH_HOME: join(root, 'default-home'), SHUAN_OWNER_NAME: 'owner', SHUAN_OWNER_PASSWORD: 'test-owner-password-123',
    SHUAN_DEEPSEEK_API_KEY: 'sk-fake-web-test', SHUAN_DSH_STUB: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
})
const stopped = once(service, 'exit')
let log = ''
service.stdout.on('data', (c) => { log += c })
service.stderr.on('data', (c) => { log += c })
let browser
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
try {
  let ready = false
  for (let i = 0; i < 100; i++) {
    try { const res = await fetch(origin + '/api/access'); if (res.ok) { ready = true; break } } catch { /* 起服务 */ }
    await sleep(100)
  }
  assert.ok(ready, log)
  const worker = readdirSync('dist/assets').find((file) => /^pdf.worker.*\.mjs$/.test(file))
  assert.ok(worker)
  const asset = await fetch(`${origin}/assets/${worker}`)
  assert.ok(asset.headers.get('content-type').includes('javascript'), 'PDF worker must be served as JavaScript')
  assert.ok((await fetch(`${origin}/pdfjs/wasm/openjpeg.wasm`)).headers.get('content-type').includes('application/wasm'))
  const base = join(homedir(), 'Library/Caches/ms-playwright')
  const dir = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1)
  const mac = readdirSync(join(base, dir)).find((d) => d.startsWith('chrome-mac'))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || join(base, dir, mac, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing') })
  const a = await browser.newContext()
  const b = await browser.newContext()
  for (const context of [a, b]) await context.addInitScript(() => {
    window.__events = []
    const Original = window.EventSource
    window.EventSource = class extends Original {
      constructor(...args) { super(...args); this.addEventListener('session.event', (event) => window.__events.push(event.data)) }
    }
  })
  const page = await a.newPage()
  const other = await b.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  other.on('pageerror', (e) => errors.push(e.message))
  await Promise.all([page.goto(origin), other.goto(origin)])
  await page.getByRole('button', { name: '主人登录', exact: true }).waitFor()
  await other.getByRole('button', { name: '主人登录', exact: true }).waitFor()
  const api = async (context, route, method = 'GET', data) => {
    const who = await (await context.request.get(origin + '/api/access')).json()
    return context.request.fetch(origin + route, { method, headers: { Origin: origin, 'X-Shuan-Identity': who.id }, data })
  }
  const userA = await (await api(a, '/api/access')).json()
  const userB = await (await api(b, '/api/access')).json()
  assert.notEqual(userA.id, userB.id)
  assert.equal(await page.getByRole('button', { name: '设置', exact: true }).count(), 0)
  assert.equal(await page.getByTitle('华安设置', { exact: true }).count(), 0)
  assert.equal((await api(a, '/bridge/config')).status(), 403)
  assert.equal((await api(a, '/bridge/config', 'POST', { apiKey: 'attack' })).status(), 403)
  assert.equal((await api(a, '/api/owner/snapshot')).status(), 403)
  assert.equal((await api(a, '/bridge/tool-call', 'POST', { name: 'library.stats' })).status(), 404)
  assert.equal((await a.request.post(origin + '/api/login', { headers: { Origin: 'https://evil.example' }, data: {} })).status(), 403)
  await page.evaluate(() => { location.hash = '#/library' })
  await page.getByRole('button', { name: '导入', exact: true }).first().waitFor()
  const localBooks = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const req = indexedDB.open('shuan-guest-db', 1); req.onsuccess = () => resolve(req.result); req.onerror = reject })
    const snapshot = await new Promise((resolve) => { const req = db.transaction('kv').objectStore('kv').get('library'); req.onsuccess = () => resolve(req.result) })
    db.close()
    return snapshot?.books?.length
  })
  assert.equal(localBooks, 3)
  const epub = zipSync({
    'mimetype': strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
    'book.opf': strToU8('<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>游客导入验收</dc:title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>'),
    'c.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一章</h1><p>仅保存在游客浏览器中的正文。</p></body></html>'),
  })
  await page.getByRole('button', { name: '导入', exact: true }).first().click()
  await page.getByRole('dialog', { name: '导入书籍' }).locator('input[type=file]').setInputFiles([
    { name: 'guest.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(epub) },
    { name: '游客PDF.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdfFixture([[['中文正文测试内容', 50, 680, 12], ['下一行继续阅读。', 50, 662, 12]]], true, [{ page: 1, x: 50, y: 400, width: 240, height: 160 }]), 'base64') },
  ])
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.waitForTimeout(500)
  await page.reload()
  await page.getByText('游客导入验收', { exact: true }).first().waitFor()
  const stored = await page.evaluate(async () => {
    const db = await new Promise((resolve) => { const req = indexedDB.open('shuan-guest-db'); req.onsuccess = () => resolve(req.result) })
    const value = await new Promise((resolve) => { const req = db.transaction('kv').objectStore('kv').get('library'); req.onsuccess = () => resolve(req.result) })
    db.close(); return value
  })
  assert.equal(stored.books.length, 5)
  assert.ok(stored.books.find((book) => book.title === '游客PDF').fileData.startsWith('data:application/pdf;base64,'))
  const importedPdf = stored.books.find((book) => book.title === '游客PDF')
  assert.ok(importedPdf.cover.image?.startsWith('data:image/'), '导入时已生成首页封面')
  assert.ok(importedPdf.pdfReading && importedPdf.blocks.some((block) => block.type === 'figure'), '导入完成即保存首次转换正文与插图')
  const pdfId = importedPdf.id
  const readerWorkers = []
  page.on('request', (request) => { if (request.url().includes('pdf.worker')) readerWorkers.push(request.url()) })
  await page.goto(origin + '/#/read/' + pdfId)
  await page.locator('[data-reader-viewport]').waitFor({ timeout: 30000 })
  await page.getByText('中文正文测试内容下一行继续阅读。', { exact: true }).waitFor()
  assert.equal(readerWorkers.length, 0, '首次阅读复用导入缓存，不再启动转换程序')
  await page.waitForFunction(() => document.querySelector('figure img')?.naturalWidth > 0)
  await page.getByRole('button', { name: '查看 PDF 原版', exact: true }).click()
  assert.ok((await page.locator('iframe').getAttribute('src')).startsWith('blob:'))
  await page.getByRole('button', { name: '返回阅读版', exact: true }).click()
  await page.waitForTimeout(300)
  await page.reload()
  await page.locator('[data-reader-viewport]').waitFor()
  await page.waitForFunction(() => document.querySelector('figure img')?.naturalWidth > 0)
  await page.goto(origin)
  await page.locator('textarea').fill('游客持久对话验收')
  await page.locator('textarea').press('Enter')
  await page.getByText('（stub）桥链路已通', { exact: false }).first().waitFor({ timeout: 10000 }).catch(async () => {
    await page.waitForFunction(() => window.__events.some((text) => text.includes('turn/end')))
  })
  await page.waitForTimeout(500)
  await page.reload()
  await page.getByText('游客持久对话验收', { exact: true }).first().waitFor()
  console.log('✓ 三本默认书、EPUB/PDF 导入与刷新、PDF 首页封面、导入初次转换与图片恢复、游客对话持久保存')
  await page.evaluate(async (id) => {
    for (let i = 0; i < 30; i++) {
      const controller = new AbortController()
      const res = await fetch('/bridge/api/stream?identity=' + id, { signal: controller.signal })
      const reader = res.body.getReader()
      await reader.read()
      controller.abort()
      await reader.cancel().catch(() => {})
    }
  }, userA.id)
  assert.equal((await api(a, '/api/access')).status(), 200)
  console.log('✓ 游客身份独立、设置隐藏、私有接口与跨站请求拒绝')
  // 使用两页面各自真实 SSE 工具处理器执行 stub；同名 session 也必须隔离。
  for (let i = 0; i < 9; i++) {
    const res = await api(a, '/bridge/api/prompt', 'POST', { sessionId: 'quota-test', requestId: `req-${i}`, prompt: `游客甲第 ${i} 次提问` })
    assert.equal(res.status(), 200, await res.text())
  }
  assert.equal((await api(a, '/bridge/api/prompt', 'POST', { sessionId: 'quota-test', requestId: 'overflow', prompt: '超额' })).status(), 429)
  assert.equal((await (await api(b, '/api/access')).json()).remaining, 10)
  assert.equal(await other.evaluate(() => window.__events.some((text) => text.includes('游客甲') || text.includes('游客持久对话'))), false)
  const duplicate = await api(a, '/bridge/api/prompt', 'POST', { sessionId: 'quota-test', requestId: 'req-0', prompt: '重复' })
  assert.equal(duplicate.status(), 409)
  assert.equal((await api(a, '/bridge/api/usage?sessionId=../model')).status(), 400)
  console.log('✓ 游客第 11 次拒绝、重复请求不执行、另一游客额度独立')
  await page.getByRole('button', { name: '主人登录', exact: true }).click()
  await page.getByLabel('账号', { exact: true }).fill('owner')
  await page.getByLabel('密码', { exact: true }).fill('test-owner-password-123')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('button', { name: '退出账号', exact: true }).waitFor()
  assert.equal((await (await api(a, '/api/access')).json()).role, 'owner')
  const captionKey = 'translate:zh-CN:book-test:figure#0'
  const captionRoute = '/api/owner/kv?key=' + encodeURIComponent(captionKey)
  const captionValue = { src: 'An illustration.', text: '一幅插图。' }
  const captionSave = await api(a, captionRoute, 'PUT', { value: captionValue, version: 0 })
  assert.equal(captionSave.status(), 200, '图注与列表项译文键应允许保存')
  assert.deepEqual((await (await api(a, captionRoute)).json()).value, captionValue)
  for (const key of ['', '../library', 'bad/key', 'bad key', 'x'.repeat(201)]) {
    assert.equal((await api(a, '/api/owner/kv?key=' + encodeURIComponent(key), 'PUT', { value: {}, version: 0 })).status(), 400)
  }
  assert.ok(await page.getByRole('button', { name: '设置', exact: true }).count())
  assert.equal(await page.getByText('游客持久对话验收', { exact: true }).count(), 0)
  await page.goto(origin + '/#/settings')
  const privatePdf = { ...stored.books.find((book) => book.title === '游客PDF'), title: '主人PDF' }
  const sourceBook = stored.books.find((book) => book.title === '游客导入验收')
  const privateBook = { ...sourceBook, title: '主人专属书', blocks: [
    ...sourceBook.blocks,
    { id: 'verify-list', type: 'list', items: ['Owner list cache verification.'] },
    { id: 'verify-figure', type: 'figure', caption: 'An illustration for owner cache verification.', image: privatePdf.blocks.find(block => block.type === 'figure').image },
  ] }
  const bundle = { app: 'shuan-workspace', version: 1, values: { library: { ...stored, books: [privateBook, privatePdf] }, sessions: [] } }
  await page.getByLabel('首次迁移到私人空间', { exact: false }).setInputFiles({ name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bundle)) })
  await page.waitForTimeout(500)
  await page.goto(origin + '/#/library')
  await page.getByText('主人专属书', { exact: true }).first().waitFor()
  assert.equal(await page.getByText('游客导入验收', { exact: true }).count(), 0)
  let translationCalls = 0
  await page.route('https://translate.googleapis.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' } })
    }
    translationCalls += 1
    const q = new URLSearchParams(route.request().postData() || '').get('q') || ''
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify([[[`【译】${q}`, q, null, null, 3]], null, 'en']) })
  })
  await page.goto(origin + '/#/read/' + privateBook.id)
  await page.locator('[data-reader-viewport]').waitFor()
  await page.getByRole('button', { name: '双语', exact: true }).click()
  const expectedCache = ['verify-list#0', 'verify-figure#0'].map(key => `translate:zh-CN:${privateBook.id}:${key}`)
  await page.waitForFunction(() => document.querySelectorAll('[data-translation][data-state="ready"]').length >= 2)
  await page.waitForFunction(async ({ keys, id }) => {
    const snapshot = await (await fetch('/api/owner/snapshot', { headers: { 'X-Shuan-Identity': id } })).json()
    return keys.every(key => snapshot[key]?.value?.text?.startsWith('【译】'))
  }, { keys: expectedCache, id: 'owner' })
  assert.equal(await page.getByRole('alert').count(), 0, '双语缓存不触发全局保存错误')
  const callsBeforeReload = translationCalls
  await page.reload()
  await page.waitForFunction(() => document.querySelectorAll('[data-translation][data-state="ready"]').length >= 2)
  assert.equal(translationCalls, callsBeforeReload, '刷新后复用主人列表与图注译文缓存')
  await page.getByRole('button', { name: '双语', exact: true }).click()
  console.log('✓ 主人列表与图注双语缓存保存、刷新命中，无全局存储错误')
  await page.goto(origin)
  await page.locator('textarea').fill('主人持久对话验收')
  await page.locator('textarea').press('Enter')
  await page.waitForFunction(() => window.__events.some((text) => text.includes('turn/end')))
  await page.waitForTimeout(500)
  await page.reload()
  await page.getByText('主人持久对话验收', { exact: true }).first().waitFor()
  const saved = await api(a, '/api/owner/kv?key=test-private', 'PUT', { value: { private: 'owner-only' }, version: 0 })
  assert.equal(saved.status(), 200)
  assert.equal((await api(b, '/api/owner/kv?key=test-private')).status(), 403)
  for (let i = 0; i < 11; i++) {
    const res = await api(a, '/bridge/api/prompt', 'POST', { sessionId: 'owner-test', requestId: `owner-${i}`, prompt: '主人提问' })
    assert.equal(res.status(), 200, await res.text())
  }
  const login = await api(b, '/api/login', 'POST', { name: 'owner', password: 'test-owner-password-123' })
  assert.equal(login.status(), 200)
  assert.deepEqual((await (await api(b, '/api/owner/kv?key=test-private')).json()).value, { private: 'owner-only' })
  await other.goto(origin + '/#/library')
  await other.getByText('主人专属书', { exact: true }).first().waitFor()
  await other.goto(origin + '/#/read/' + privatePdf.id)
  await other.locator('[data-reader-viewport]').waitFor({ timeout: 30000 })
  await other.getByText('中文正文测试内容下一行继续阅读。', { exact: true }).waitFor()
  await other.waitForTimeout(500)
  const ownerCache = await (await api(b, '/api/owner/snapshot')).json()
  const cachedPdf = ownerCache.library.value.books.find((book) => book.id === privatePdf.id)
  assert.ok(cachedPdf.pdfReading)
  assert.ok(cachedPdf.cover.image?.startsWith('data:image/'), '主人封面随私人书库保存')
  assert.ok(cachedPdf.blocks.some((block) => block.type === 'figure' && block.image?.startsWith('data:image/')), '主人插图持久化到私人书库')
  await other.reload()
  await other.locator('[data-reader-viewport]').waitFor()
  await other.waitForFunction(() => document.querySelector('figure img')?.naturalWidth > 0)
  await other.getByRole('button', { name: '查看 PDF 原版', exact: true }).click()
  assert.ok((await other.locator('iframe').getAttribute('src')).startsWith('blob:'))
  await other.goto(origin)
  await other.getByText('主人持久对话验收', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '退出账号', exact: true }).click()
  try { await page.getByRole('button', { name: '主人登录', exact: true }).waitFor() }
  catch (error) { console.error('退出失败时的页面提示：', await page.getByRole('alert').allTextContents()); throw error }
  assert.equal((await (await api(a, '/api/access')).json()).role, 'guest')
  assert.equal((await api(a, '/api/owner/snapshot')).status(), 403)
  assert.equal(await page.getByText('主人持久对话验收', { exact: true }).count(), 0)
  await page.getByText('游客持久对话验收', { exact: true }).first().waitFor()
  assert.equal((await (await api(a, '/api/access')).json()).remaining, 0)
  const stale = await a.request.post(origin + '/bridge/api/prompt', { headers: { Origin: origin, 'X-Shuan-Identity': 'owner' }, data: { sessionId: 'stale', requestId: 'stale', prompt: '旧页面' } })
  assert.equal(stale.status(), 401)
  await page.goto(origin + '/#/settings')
  await page.getByText('此页面仅对主人账号开放。').waitFor()
  assert.equal(await page.getByLabel('密码', { exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  console.log('✓ 主人登录、跨浏览器私人存储、超过十次对话、退出恢复游客与原额度')
} catch (error) {
  console.error('Web 验收服务日志：', log.slice(-6000))
  throw error
} finally {
  await browser?.close()
  service.kill('SIGTERM')
  await stopped
  console.log(`验收目录保留：${root}`)
}

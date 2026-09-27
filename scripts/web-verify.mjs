/* 自行启动 Web 服务与隔离浏览器；假 Key、真实桥 stub，不触碰个人数据。 */
import assert from 'node:assert/strict'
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
    { name: '游客PDF.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF') },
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
  const pdfId = stored.books.find((book) => book.title === '游客PDF').id
  await page.goto(origin + '/#/read/' + pdfId)
  await page.locator('iframe').waitFor()
  assert.ok((await page.locator('iframe').getAttribute('src')).startsWith('blob:'))
  await page.goto(origin)
  await page.locator('textarea').fill('游客持久对话验收')
  await page.locator('textarea').press('Enter')
  await page.getByText('（stub）桥链路已通', { exact: false }).first().waitFor({ timeout: 10000 }).catch(async () => {
    await page.waitForFunction(() => window.__events.some((text) => text.includes('turn/end')))
  })
  await page.waitForTimeout(500)
  await page.reload()
  await page.getByText('游客持久对话验收', { exact: true }).first().waitFor()
  console.log('✓ 三本默认书、EPUB/PDF 导入与刷新、PDF 原文件恢复、游客对话持久保存')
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
  assert.ok(await page.getByRole('button', { name: '设置', exact: true }).count())
  assert.equal(await page.getByText('游客持久对话验收', { exact: true }).count(), 0)
  await page.goto(origin + '/#/settings')
  const privateBook = { ...stored.books.find((book) => book.title === '游客导入验收'), title: '主人专属书' }
  const privatePdf = { ...stored.books.find((book) => book.title === '游客PDF'), title: '主人PDF' }
  const bundle = { app: 'shuan-workspace', version: 1, values: { library: { ...stored, books: [privateBook, privatePdf] }, sessions: [] } }
  await page.getByLabel('首次迁移到私人空间', { exact: false }).setInputFiles({ name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bundle)) })
  await page.waitForTimeout(500)
  await page.goto(origin + '/#/library')
  await page.getByText('主人专属书', { exact: true }).first().waitFor()
  assert.equal(await page.getByText('游客导入验收', { exact: true }).count(), 0)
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
  await other.locator('iframe').waitFor()
  assert.ok((await other.locator('iframe').getAttribute('src')).startsWith('blob:'))
  await other.goto(origin)
  await other.getByText('主人持久对话验收', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '退出账号', exact: true }).click()
  await page.getByRole('button', { name: '主人登录', exact: true }).waitFor()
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

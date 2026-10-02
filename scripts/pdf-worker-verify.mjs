/* 自启静态服务和隔离浏览器，复现重启前错误 MIME 被浏览器缓存的升级场景。 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve, extname, sep } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { pdfFixture } from './pdf-fixture.mjs'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'

const root = join(PROJECT_ROOT, 'dist')
const worker = readdirSync(join(root, 'assets')).find((name) => /^pdf.worker.*\.mjs$/.test(name))
assert.ok(worker, '先运行 npm run build')
let oldHeaders = true
let workerRequests = 0
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.otf': 'font/otf', '.ttf': 'font/ttf' }
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const path = resolve(root, `.${url.pathname === '/' ? '/index.html' : url.pathname}`)
  if (!path.startsWith(root + sep) || !existsSync(path)) { res.writeHead(404); res.end(); return }
  const isWorker = url.pathname === `/assets/${worker}`
  if (isWorker) workerRequests++
  res.writeHead(200, { 'Content-Type': isWorker && oldHeaders ? 'application/octet-stream' : types[extname(path)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' })
  res.end(readFileSync(path))
}).listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = `http://127.0.0.1:${server.address().port}`
let browser
try {
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const dir = readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort().at(-1)
  const mac = readdirSync(join(cache, dir)).find((name) => name.startsWith('chrome-mac'))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || join(cache, dir, mac, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'), headless: true })
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(origin)
  const oldType = await page.evaluate(async (worker) => {
    const response = await fetch(`/assets/${worker}`)
    await response.arrayBuffer()
    return response.headers.get('content-type')
  }, worker)
  assert.equal(oldType, 'application/octet-stream')
  oldHeaders = false
  const cachedType = await page.evaluate(async (worker) => (await fetch(`/assets/${worker}`)).headers.get('content-type'), worker)
  assert.equal(cachedType, 'application/octet-stream', '修复服务后浏览器仍复用错误的旧响应头')
  assert.equal(workerRequests, 1, '第二次请求确实没有打到服务，复现真实 HTTP 缓存')
  const book = { id: 'pdf-cached-worker', title: 'PDF缓存回归', author: '验收', format: 'pdf', category: 'uncategorized', tags: [], cover: { color: '#777', glyph: '书' }, addedAt: 1, progress: 0, fileData: `data:application/pdf;base64,${pdfFixture([[['A readable PDF after a server upgrade.', 50, 680]]])}` }
  await page.evaluate(async (book) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('shuan-db', 1)
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv') }
      req.onsuccess = () => resolve(req.result); req.onerror = reject
    })
    const tx = db.transaction('kv', 'readwrite')
    tx.objectStore('kv').put({ books: [book], categories: [{ id: 'uncategorized', name: '未分类' }], annotations: [], view: 'table' }, 'library')
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject })
    db.close()
  }, book)
  await page.goto(`${origin}/#/read/${book.id}`)
  await page.reload()
  await page.waitForFunction(() => document.querySelector('[data-reader-viewport]') || document.querySelector('[role="status"]')?.textContent.includes('失败'), null, { timeout: 30000 })
  assert.equal(await page.locator('[data-reader-viewport]').count(), 1, '旧 worker MIME 已缓存时，更新后的阅读器仍须转换成功')
  assert.ok(workerRequests > 1, '新的转换程序请求避开旧缓存')
  console.log('✓ 实际 HTTP 缓存中的旧 worker MIME 不影响升级后 PDF 转换')
} finally {
  await browser?.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}

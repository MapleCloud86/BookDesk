/* 路由冒烟验收：跳转（含整页视图）后页面必须立刻更新，不需要刷新。
   用法：node scripts/nav-verify.mjs（自行启动隔离的前端与桥）

   为什么需要它：这一类 bug 是「hook 被写在早退分支之后」——
   主路由之间跳转 hook 数量不变、毫无征兆，一旦进入 #/read/* 或 #/architecture
   再回来，hook 数量就变了，React 抛 "Rendered fewer hooks than expected"，
   表现为「跳转后页面一片空白，必须刷新才显示」。
   tsc / 边界检查 / 构建都抓不到，只有真跑一遍浏览器才看得见。

   用独立浏览器上下文（不碰用户本地数据）。发现问题以非零码退出。 */
import { chromium } from 'playwright-core'
import { verifyInspector } from './inspector-verify.mjs'
import { verifyReader, verifyBilingual, verifyTypography, verifyReadingActions } from './reader-verify.mjs'
import { readdirSync, mkdtempSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'
import { join } from 'node:path'

function findChromium() {
  const base = join(process.env.HOME ?? '', 'Library/Caches/ms-playwright')
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort()
  const root = join(base, dirs[dirs.length - 1])
  const sub = readdirSync(root).find((d) => d.startsWith('chrome-mac'))
  return join(root, sub, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
}

async function freePort() {
  const server = net.createServer()
  server.listen(0)
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}
const webPort = await freePort()
const bridgePort = await freePort()
const home = mkdtempSync(join(tmpdir(), 'shuan-nav-verify-'))
const service = spawn(process.execPath, [join(PROJECT_ROOT, 'scripts/start.mjs'), '--port', String(webPort)], {
  cwd: PROJECT_ROOT,
  env: { ...process.env, SHUAN_BRIDGE_PORT: String(bridgePort), SHUAN_DSH_HOME: home,
    SHUAN_DSH_WORKSPACE: join(home, 'workspace'), SHUAN_DSH_STUB: '1', SHUAN_DEEPSEEK_API_KEY: 'sk-invalid-nav', DEEPSEEK_API_KEY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
const closed = once(service, 'close')
let serviceLog = ''
service.stdout.on('data', (d) => { serviceLog += d })
service.stderr.on('data', (d) => { serviceLog += d })
const url = `http://localhost:${webPort}/`
let browser
try {
  let ready = false
  for (let i = 0; i < 80; i++) {
    try {
      const responses = await Promise.all([fetch(url), fetch(`http://127.0.0.1:${bridgePort}/health`)])
      if (responses.every((r) => r.ok)) { ready = true; break }
    } catch { /* 等待自己启动的服务 */ }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (!ready) throw new Error(`服务启动失败：${serviceLog}`)
  browser = await chromium.launch({ executablePath: findChromium() })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript((base) => localStorage.setItem('shuan.dshUrl', base), `http://127.0.0.1:${bridgePort}`)
  const page = await context.newPage()
  const errors = []
  page.on('response', (response) => {
    if (response.status() >= 400) console.log(`HTTP ${response.status()} ${response.url()}`)
  })
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`)
  })

  const seq = ['#/', '#/library', '#/read/doc-paper', '#/library', '#/architecture', '#/', '#/read/doc-paper', '#/plugins']
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1500)

  let failed = 0
  for (const hash of seq) {
    const errsBefore = errors.length
    /**
     * 每一步只做一件事：改 hash（不刷新），看页面有没有自己更新。
     * 唯一要容忍的意外是**开发服务器把页面自己重载了**（Vite 首次预打包发现新依赖时会
     * reload，表现为 `Execution context was destroyed`）—— 这不是应用的行为，重设一次 hash 即可；
     * 判据一个字都没放宽（还是要正文 > 80、还要有壳层、还不许有新错误）。
     */
    let info = null
    for (let attempt = 0; attempt < 3 && !info; attempt += 1) {
      try {
        await page.evaluate((h) => {
          location.hash = h
        }, hash)
        // 等页面真有内容，而不是等一个固定时长：首访图书馆要先落种子、Google Fonts 的 CJK 子集
        // 也是分批到达的，800ms 在慢机器上会量到一张白页（历史上真的偶发过）。
        // 等不到不在这里判失败，交给下面那套判据如实报出来。
        await page
          .waitForFunction(
            () => document.body.innerText.length > 80 && !!document.querySelector('aside, main, [class*=pageWrap]'),
            null,
            { timeout: 8000 },
          )
          .catch(() => {})
        await page.waitForTimeout(150)
        info = await page.evaluate(() => ({
          hash: location.hash,
          length: document.body.innerText.length,
          // 页面主体是否还在（崩溃时会只剩壳层或空白）
          hasShell: !!document.querySelector('aside, main, [class*=pageWrap]'),
        }))
      } catch (error) {
        info = null
        if (!/Execution context was destroyed|Target closed|navigating/i.test(String(error))) throw error
        await page.waitForTimeout(600)
      }
    }
    if (!info) {
      failed += 1
      console.log(`✗ ${hash.padEnd(20)} → 连读三次都被页面重载打断（开发服务器不稳？）`)
      continue
    }
    const newErrors = errors.length - errsBefore
    const ok = info.length > 80 && info.hasShell && newErrors === 0
    if (!ok) failed += 1
    console.log(`${ok ? '✓' : '✗'} ${hash.padEnd(20)} → hash=${info.hash.padEnd(20)} 正文=${String(info.length).padStart(5)} 新增错误=${newErrors}`)
  }

  await verifyInspector(page, url)
  await verifyReadingActions(page, url)
  await verifyReader(page, url)
  await verifyTypography(page, url)
  await verifyBilingual(page, url)

  console.log('=== 页面错误总数:', errors.length, '===')
  if (errors.length) console.log(errors.slice(0, 3).join('\n---\n'))
  console.log(failed === 0 && errors.length === 0 ? '全部通过：跳转无需刷新' : `有 ${failed} 步不通过`)
  process.exitCode = failed === 0 && errors.length === 0 ? 0 : 1
} finally {
  await browser?.close()
  service.kill('SIGTERM')
  await closed
}

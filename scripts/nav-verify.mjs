/* 路由冒烟验收：跳转（含整页视图）后页面必须立刻更新，不需要刷新。
   用法：node scripts/nav-verify.mjs [app-url]        （默认 http://localhost:5173/）

   为什么需要它：这一类 bug 是「hook 被写在早退分支之后」——
   主路由之间跳转 hook 数量不变、毫无征兆，一旦进入 #/read/* 或 #/architecture
   再回来，hook 数量就变了，React 抛 "Rendered fewer hooks than expected"，
   表现为「跳转后页面一片空白，必须刷新才显示」。
   tsc / 边界检查 / 构建都抓不到，只有真跑一遍浏览器才看得见。

   用独立浏览器上下文（不碰用户本地数据）。发现问题以非零码退出。 */
import { chromium } from 'playwright-core'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

function findChromium() {
  const base = join(process.env.HOME ?? '', 'Library/Caches/ms-playwright')
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort()
  const root = join(base, dirs[dirs.length - 1])
  const sub = readdirSync(root).find((d) => d.startsWith('chrome-mac'))
  return join(root, sub, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
}

const browser = await chromium.launch({ executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`)
})

const seq = ['#/', '#/library', '#/read/doc-paper', '#/library', '#/architecture', '#/', '#/read/doc-paper', '#/plugins']
const url = process.argv[2] || 'http://localhost:5173/'
await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)

let failed = 0
for (const hash of seq) {
  const errsBefore = errors.length
  await page.evaluate((h) => {
    location.hash = h
  }, hash)
  await page.waitForTimeout(800)
  const info = await page.evaluate(() => ({
    hash: location.hash,
    length: document.body.innerText.length,
    // 页面主体是否还在（崩溃时会只剩壳层或空白）
    hasShell: !!document.querySelector('aside, main, [class*=pageWrap]'),
  }))
  const newErrors = errors.length - errsBefore
  const ok = info.length > 80 && info.hasShell && newErrors === 0
  if (!ok) failed += 1
  console.log(`${ok ? '✓' : '✗'} ${hash.padEnd(20)} → hash=${info.hash.padEnd(20)} 正文=${String(info.length).padStart(5)} 新增错误=${newErrors}`)
}

console.log('=== 页面错误总数:', errors.length, '===')
if (errors.length) console.log(errors.slice(0, 3).join('\n---\n'))
console.log(failed === 0 ? '全部通过：跳转无需刷新' : `有 ${failed} 步不通过`)
await browser.close()
process.exit(failed === 0 ? 0 : 1)

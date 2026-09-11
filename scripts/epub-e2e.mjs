/* 端到端验收：真实浏览器里导入 epub → 打开阅读页 → 检查目录与插图。
   用法：node scripts/epub-e2e.mjs <app-url> <file.epub> [...]
   用独立的浏览器上下文（不碰用户本地数据），跑完即清空 IndexedDB。 */
import { chromium } from 'playwright-core'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function findChromium() {
  const base = join(process.env.HOME ?? '', 'Library/Caches/ms-playwright')
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort()
  const root = join(base, dirs[dirs.length - 1])
  const sub = readdirSync(root).find((d) => d.startsWith('chrome-mac'))
  return join(root, sub, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
}

const [url, ...argvFiles] = process.argv.slice(2)
const files = process.env.E2E_LIST
  ? readFileSync(process.env.E2E_LIST, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
  : argvFiles
if (!url || files.length === 0) {
  console.error('用法：node scripts/epub-e2e.mjs <app-url> <file.epub> [...]')
  process.exit(2)
}

const browser = await chromium.launch({ executablePath: findChromium() })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200))
})
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message.slice(0, 200)))

let failures = 0
const check = (ok, label, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ' — ' + detail : ''}`)
}

await page.goto(url + '#/library', { waitUntil: 'domcontentloaded' })
// 清掉本地库，保证每次从空库开始
await page.evaluate(async () => {
  indexedDB.deleteDatabase('shuan-db')
  localStorage.clear()
})
await page.goto(url + '#/library', { waitUntil: 'domcontentloaded' })
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2000)
console.log('当前路由:', await page.evaluate(() => location.hash))
console.log('可见按钮:', (await page.locator('button:visible').allInnerTexts()).slice(0, 12).join(' | '))

for (const file of files) {
  console.log(`\n=== ${file.split('/').pop()} ===`)

  // 打开导入对话框并给隐藏 input 塞文件
  await page.getByRole('button', { name: /导入/ }).first().click()
  const input = page.locator('input[type="file"][accept*="epub"]')
  await input.waitFor({ state: 'attached' })
  await input.setInputFiles(file)
  await page.waitForTimeout(1500)
  for (let i = 0; i < 120; i++) {
    if ((await page.locator('svg.lucide-circle-check-big, svg.lucide-circle-check').count()) > 0) break
    if ((await page.locator('svg.lucide-circle-x').count()) > 0) break
    await page.waitForTimeout(1000)
  }
  const importError = await page.locator('svg.lucide-circle-x').count()
  const importOk = await page.locator('svg.lucide-circle-check-big, svg.lucide-circle-check').count()
  check(importError === 0, '导入无报错', importError ? '对话框里出现失败项' : '')
  check(importOk > 0, '导入完成')
  await page.getByRole('button', { name: '完成' }).click({ timeout: 120000 })
  await page.waitForTimeout(1200)

  // 打开这本书：直接用路由进入阅读页（书库 DOM 结构随视图变化，不稳）
  const stem = file.split('/').pop().replace(/\.epub$/i, '')
  const bookId = await page.evaluate(async (want) => {
    const open = indexedDB.open('shuan-db')
    const db = await new Promise((res) => {
      open.onsuccess = () => res(open.result)
    })
    const snap = await new Promise((res) => {
      const tx = db.transaction('kv', 'readonly').objectStore('kv').get('library')
      tx.onsuccess = () => res(tx.result)
    })
    db.close()
    const books = snap?.books ?? []
    const imported = books.find((b) => b.id.startsWith('book-'))
    return (imported ?? books.find((b) => want.startsWith(b.title?.slice(0, 4) ?? '')) ?? books[0])?.id ?? ''
  }, stem)
  if (!bookId) {
    check(false, '导入的书写进库', '本地库里没有新书')
    continue
  }
  await page.goto(`${url}#/read/${bookId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500)

  const inReader = await page.locator('article [data-block-id]').count()
  check(inReader > 50, '正文渲染', `${inReader} 个内容块`)

  const tocItems = page.locator('nav button')
  const tocCount = await tocItems.count()
  check(tocCount > 3, '目录面板有条目', `${tocCount} 条`)

  const disabledCount = await page.locator('nav button[disabled]').count()

  // 点目录中间的一项：应跳到对应块
  let jumped = false
  let targetText = ''
  if (tocCount > 2) {
    const idx = Math.floor(tocCount / 2)
    targetText = (await tocItems.nth(idx).innerText()).trim()
    const enabled = tocItems.nth(idx).locator('xpath=self::*[not(@disabled)]')
    if ((await enabled.count()) > 0) {
      await tocItems.nth(idx).click()
      await page.waitForTimeout(1200)
      jumped = await page.evaluate(() => {
        const el = document.querySelector('article [data-block-id]')
        const scroller = el?.closest('[class*="scroll"]')
        return (scroller?.scrollTop ?? 0) > 100
      })
    }
  }
  check(jumped, '点目录能跳到对应位置', targetText.slice(0, 20))

  // 图片：<img> 是否真的加载出来（naturalWidth > 0）
  const imgStats = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('article figure img'))
    return {
      total: imgs.length,
      loaded: imgs.filter((i) => i.naturalWidth > 0 && i.naturalHeight > 0).length,
      broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
      figures: document.querySelectorAll('article figure').length,
      sample: imgs.slice(0, 3).map((i) => `${i.naturalWidth}x${i.naturalHeight}`),
    }
  })
  check(
    imgStats.total === 0 || imgStats.broken === 0,
    '插图全部可解码',
    `图 ${imgStats.total}/${imgStats.figures} 块，解码成功 ${imgStats.loaded}，坏图 ${imgStats.broken}，样例 ${imgStats.sample.join(',')}`,
  )

  // 高亮跟随：滚到底部后目录应高亮靠后的条目
  await page.evaluate(() => {
    const el = document.querySelector('article [data-block-id]')
    const scroller = el?.closest('[class*="scroll"]')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  })
  await page.waitForTimeout(900)
  const activeIndex = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('nav button'))
    return items.findIndex((b) => /Active/.test(b.className) || b.className.includes('itemActive'))
  })
  check(activeIndex > tocCount * 0.5, '滚动后目录高亮跟随', `高亮第 ${activeIndex + 1}/${tocCount} 条（置灰 ${disabledCount} 条）`)

  // 返回书库
  await page.locator('nav button[title="返回图书馆"], button[title="返回图书馆"]').first().click()
  await page.waitForTimeout(800)
}

const realErrors = consoleErrors.filter((e) => !/favicon|Download the React DevTools/.test(e))
check(realErrors.length === 0, '无控制台错误', realErrors.slice(0, 3).join(' | '))

await context.close()
await browser.close()
console.log(failures === 0 ? '\n端到端全部通过' : `\n端到端失败 ${failures} 项`)
process.exit(failures === 0 ? 0 : 1)

/* 横向阅读回归：复用导航验收自启服务与隔离数据。 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

/**
 * Google Fonts 的 CJK 子集是分批到达的，字一换就重排：
 * 量几何（段落在第几栏、是否对齐页首）之前先等排版稳定，否则慢网络下会偶发假失败。
 */
async function settleLayout(page) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(200)
}

export async function verifyReader(page, url) {
  await page.waitForTimeout(250)
  const settle = () => settleLayout(page)
  await page.evaluate(async () => {
    localStorage.setItem('shuan.reader', JSON.stringify({ fontScale: 1, width: null }))
    const { loadLibrarySnapshot, saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    const snapshot = await loadLibrarySnapshot()
    const block = snapshot.books.find((book) => book.id === 'doc-paper').blocks.filter((block) => block.type === 'paragraph').at(-1)
    snapshot.annotations.push({ id: 'verify-reader-note', documentId: 'doc-paper', blockId: block.id, quote: block.text.slice(0, 18), note: '定位验证', color: 'accent', createdAt: Date.now() })
    await saveLibrarySnapshot(snapshot)
  })
  await page.goto(`${url}#/read/doc-paper`)
  await page.reload()
  const viewport = page.locator('[data-reader-viewport]')
  await viewport.waitFor()
  assert.equal(await viewport.getAttribute('data-mode'), 'paged', '旧偏好未指定模式时默认横向')
  const next = page.getByRole('button', { name: '下一页', exact: true })
  const prev = page.getByRole('button', { name: '上一页', exact: true })
  await page.waitForFunction(() => Number(document.querySelector('[data-reader-viewport]')?.getAttribute('data-pages')) > 1)
  await next.click()
  await page.waitForFunction(() => Number(document.querySelector('[data-reader-viewport]')?.getAttribute('data-page')) > 0)
  assert.ok(await viewport.evaluate((el) => el.scrollLeft > 0 && el.scrollTop === 0))
  await viewport.focus()
  const before = Number(await viewport.getAttribute('data-page'))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction((before) => Number(document.querySelector('[data-reader-viewport]')?.getAttribute('data-page')) === before + 1, before)
  await prev.click()
  await page.waitForFunction((before) => Number(document.querySelector('[data-reader-viewport]')?.getAttribute('data-page')) === before, before)
  const anchor = await viewport.evaluate((el) => {
    const bounds = el.getBoundingClientRect()
    return [...el.querySelectorAll('[data-block-id]')].find((block) => [...block.getClientRects()].some((r) => r.left >= bounds.left - 1 && r.left < bounds.right && r.bottom > bounds.top))?.getAttribute('data-block-id')
  })
  await settle()
  await page.getByLabel('阅读模式', { exact: true }).selectOption('scroll')
  assert.equal(await viewport.getAttribute('data-mode'), 'scroll')
  assert.ok(await viewport.evaluate((el, id) => {
    const block = [...el.querySelectorAll('[data-block-id]')].find((b) => b.getAttribute('data-block-id') === id)
    const rect = block?.getBoundingClientRect()
    const bounds = el.getBoundingClientRect()
    return rect && rect.bottom > bounds.top && rect.top < bounds.bottom
  }, anchor), '切换模式保留当前段落')
  await page.reload()
  await viewport.waitFor()
  assert.equal(await viewport.getAttribute('data-mode'), 'scroll', '阅读模式刷新后保留')
  await page.getByLabel('阅读模式', { exact: true }).selectOption('paged')
  await settle()
  const toc = page.locator('nav button[data-block-id]').last()
  const target = await toc.getAttribute('data-block-id')
  await toc.click()
  await page.waitForFunction((id) => {
    const viewport = document.querySelector('[data-reader-viewport]')
    const block = [...document.querySelectorAll('article [data-block-id]')].find((el) => el.getAttribute('data-block-id') === id)
    if (!viewport || !block) return false
    const bounds = viewport.getBoundingClientRect()
    return [...block.getClientRects()].some((rect) => rect.left >= bounds.left - 2 && rect.left < bounds.right)
  }, target, { timeout: 5000 }).catch(async (error) => {
    console.log(await viewport.evaluate((el, id) => ({ page: el.dataset.page, pages: el.dataset.pages, left: el.scrollLeft, width: el.clientWidth, scrollWidth: el.scrollWidth, bounds: el.getBoundingClientRect().toJSON(), target: [...el.querySelectorAll('[data-block-id]')].find((b) => b.getAttribute('data-block-id') === id)?.getBoundingClientRect().toJSON() }), target))
    await page.screenshot({ path: join(tmpdir(), 'bookdesk-horizontal-reader.png') })
    throw error
  })
  await page.getByRole('button', { name: '放大字号', exact: true }).click()
  assert.equal(await viewport.getAttribute('data-mode'), 'paged')
  await viewport.focus()
  await page.keyboard.press('End')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-reader-viewport]')
    return Number(el?.getAttribute('data-page')) === Number(el?.getAttribute('data-pages')) - 1
  })
  assert.equal(await next.isDisabled(), true)
  await page.keyboard.press('Home')
  await page.waitForFunction(() => document.querySelector('[data-reader-viewport]')?.getAttribute('data-page') === '0')
  assert.equal(await prev.isDisabled(), true)
  await page.getByTitle('定位到正文', { exact: true }).click()
  await page.waitForFunction(() => {
    const mark = document.querySelector('[data-ann-id="verify-reader-note"]')
    const viewport = document.querySelector('[data-reader-viewport]')
    if (!mark || !viewport) return false
    const bounds = viewport.getBoundingClientRect()
    return [...mark.getClientRects()].some((r) => r.left >= bounds.left - 1 && r.left < bounds.right)
  })
  const notePage = await viewport.getAttribute('data-page')
  await page.getByPlaceholder('写下你的想法…').focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await viewport.getAttribute('data-page'), notePage, '编辑批注不抢占方向键')
  await viewport.focus()
  await page.keyboard.press('Home')
  await page.waitForFunction(() => document.querySelector('[data-reader-viewport]')?.getAttribute('data-page') === '0')
  await viewport.evaluate((el) => {
    const start = new Touch({ identifier: 1, target: el, clientX: 300, clientY: 200 })
    const end = new Touch({ identifier: 1, target: el, clientX: 180, clientY: 200 })
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [start], bubbles: true }))
    el.dispatchEvent(new TouchEvent('touchend', { changedTouches: [end], bubbles: true }))
  })
  await page.waitForFunction(() => document.querySelector('[data-reader-viewport]')?.getAttribute('data-page') === '1')
  await page.getByRole('button', { name: '专注阅读', exact: true }).click()
  await page.setViewportSize({ width: 900, height: 700 })
  await page.waitForTimeout(300)
  assert.ok(await viewport.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), '横向模式不得出现纵向溢出')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: '退出专注', exact: true }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(tmpdir(), 'bookdesk-horizontal-reader.png') })
  console.log('✓ 横向阅读：默认模式、翻页 / 键盘 / 滑动、模式与段落位置、目录 / 批注定位、字号 / 窗口重排、首尾边界')
}

/* 双语翻译回归：端点用脚本桩掉（不连 Google、不花额度），验的是阅读器这一侧的行为——
   译文落在原文之后、中文不翻、选中译文不生成批注、译文入场时阅读位置不被推走、缓存命中不再打网络。 */
const EN_BLOCKS = [
  {
    id: 'verify-en-1',
    type: 'paragraph',
    text: 'Bilingual reading compares a translation with its source paragraph by paragraph.',
  },
  {
    id: 'verify-en-2',
    type: 'paragraph',
    text: 'The reader must never lose its place when a translation arrives above the current page.',
  },
]

export async function verifyBilingual(page, url) {
  const calls = []
  await page.route('**/translate_a/single*', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } })
    }
    const q = new URLSearchParams(route.request().postData() ?? '').get('q') ?? ''
    calls.push(q)
    // 拖一下：要验的是「译文在当前位置之前入场」，得有先跑走再落地的窗口
    await new Promise((resolve) => setTimeout(resolve, 400))
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'application/json',
      // 形状照抄真实返回：[[["译文","原文",…],…], null, "en", …]
      body: JSON.stringify([[[`【译】${q.slice(0, 12)}`, q, null, null, 3]], null, 'en']),
    })
  })

  // 英文段插在书末倒数第三块之前：末页观察到它们在「上一页」，译文入场点因此落在当前位置之前
  await page.evaluate(async (blocks) => {
    const { loadLibrarySnapshot, saveLibrarySnapshot } = await import('/src/modules/library/storage.ts')
    const snapshot = await loadLibrarySnapshot()
    const book = snapshot.books.find((entry) => entry.id === 'doc-paper')
    book.blocks = [...book.blocks.slice(0, -3), ...blocks, ...book.blocks.slice(-3)]
    await saveLibrarySnapshot(snapshot)
  }, EN_BLOCKS)

  /** 与 usePagination 的 capture() 同口径：DOM 序第一个落在视口里的块，及其命中行的左偏移 */
  const anchored = () =>
    page.evaluate(() => {
      const viewport = document.querySelector('[data-reader-viewport]')
      const bounds = viewport.getBoundingClientRect()
      for (const block of viewport.querySelectorAll('article [data-block-id]')) {
        const rect = [...block.getClientRects()].find(
          (r) => r.right > bounds.left && r.left < bounds.right && r.bottom > bounds.top && r.top < bounds.bottom,
        )
        if (rect) return { id: block.dataset.blockId, offset: Math.round(rect.left - bounds.left) }
      }
      return null
    })

  await page.goto(`${url}#/read/doc-paper`)
  await page.reload()
  const viewport = page.locator('[data-reader-viewport]')
  await viewport.waitFor()
  assert.equal(await viewport.getAttribute('data-mode'), 'paged')

  const bilingual = page.getByRole('button', { name: '双语', exact: true })
  assert.equal(await bilingual.getAttribute('aria-pressed'), 'false', '双语默认关闭')
  assert.equal(await page.locator('[data-translation]').count(), 0, '关着的时候正文里没有译文')

  // 先去末页：此刻还没有任何译文，锚点就是「开双语之前」的真位置
  await viewport.focus()
  await page.keyboard.press('End')
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-reader-viewport]')
    return Number(el?.getAttribute('data-page')) === Number(el?.getAttribute('data-pages')) - 1
  })
  await settleLayout(page)
  const anchorBefore = await anchored()
  assert.ok(anchorBefore, '末页应当有可锚定的正文块')

  await bilingual.click()
  assert.equal(await bilingual.getAttribute('aria-pressed'), 'true', '双语开关按下')
  // 待译占位的扫光必须是活的：CSS Modules 会把模块里的动效名改写成哈希名，
  // 引错名字动画会静默失效 —— build / R11 / 控制台都只在源码侧守，这里守真实渲染结果
  await page.waitForFunction(() => document.querySelector('[data-translation][data-state="pending"]'))
  const sweep = await page.evaluate(() => {
    const el = document.querySelector('[data-translation][data-state="pending"]')
    const cs = getComputedStyle(el)
    return `${cs.animationName} ${cs.animationDuration}`
  })
  assert.ok(sweep.startsWith('turn-shimmer'), `待译占位的扫光是活的（${sweep}）`)
  await page.waitForFunction(() => document.querySelectorAll('[data-translation][data-state="ready"]').length >= 2)
  await page.waitForTimeout(500)
  const anchorAfter = await anchored()
  assert.equal(anchorAfter?.id, anchorBefore.id, '译文在上一页入场后，仍停在同一段（横向翻页不会自己重排位置）')
  assert.ok(Math.abs(anchorAfter.offset - anchorBefore.offset) <= 2, `段首仍对齐页首（${anchorBefore.offset} → ${anchorAfter.offset}）`)

  // 译文挂在原文之下，且是译文而不是原文
  const placement = await page.evaluate(() => {
    const block = document.querySelector('[data-block-id="verify-en-1"]')
    const next = block?.nextElementSibling
    return {
      hasTranslation: !!next?.hasAttribute('data-translation'),
      state: next?.getAttribute('data-state') ?? '',
      text: next?.textContent ?? '',
      after: !!block && !!next && block.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
    }
  })
  assert.ok(placement.hasTranslation && placement.after, '译文紧跟在英文段落之后')
  assert.equal(placement.state, 'ready', '译文已就绪')
  assert.ok(placement.text.startsWith('【译】'), `显示的是译文：${placement.text}`)

  // 译文行的样式用断言代替肉眼：块级独立一行、左侧细线、次要色、字号略小于原文
  const look = await page.evaluate(() => {
    const el = document.querySelector('[data-block-id="verify-en-1"] + [data-translation]')
    const para = document.querySelector('[data-block-id="verify-en-1"]')
    const cs = getComputedStyle(el)
    return {
      display: cs.display,
      border: Number.parseFloat(cs.borderLeftWidth),
      color: cs.color,
      paraColor: getComputedStyle(para).color,
      sizeRatio: Number.parseFloat(cs.fontSize) / Number.parseFloat(getComputedStyle(para).fontSize),
    }
  })
  assert.equal(look.display, 'block', '译文自成一行')
  assert.ok(look.border > 0, '译文左侧有分隔细线')
  assert.notEqual(look.color, look.paraColor, '译文用次要色，与原文正文色区分开')
  assert.ok(look.sizeRatio > 0.85 && look.sizeRatio < 1, `译文略小于原文（${look.sizeRatio.toFixed(2)}×）`)

  // 英文送翻、中文不送
  assert.ok(calls.includes(EN_BLOCKS[0].text) && calls.includes(EN_BLOCKS[1].text), '两段英文都送翻了')
  assert.ok(!calls.some((q) => /[\u4e00-\u9fff]/.test(q)), '中文段落没有被送去翻译')
  assert.equal(await page.locator('[data-block-id="p-abs-q"] [data-translation]').count(), 0, '中文引文下没有译文')

  // 选中译文不弹批注工具条；选中英文原文照旧弹
  const selectAndMouseUp = (selector) =>
    page.evaluate((sel) => {
      const range = document.createRange()
      range.selectNodeContents(document.querySelector(sel))
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.querySelector('article').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    }, selector)
  await selectAndMouseUp('[data-block-id="verify-en-1"] + [data-translation]')
  await page.waitForTimeout(100)
  assert.equal(await page.getByTitle('朱批划线').count(), 0, '选中译文不生成批注入口')
  await selectAndMouseUp('[data-block-id="verify-en-1"]')
  await page.waitForTimeout(100)
  assert.equal(await page.getByTitle('朱批划线').count(), 1, '选中英文原文仍可批注')
  await page.evaluate(() => window.getSelection()?.removeAllRanges())

  // 关掉开关译文必须立刻消失（结果仍留在本机，再打开不用重译）
  await bilingual.click()
  await page.waitForFunction(() => document.querySelectorAll('[data-translation]').length === 0)
  assert.equal(await bilingual.getAttribute('aria-pressed'), 'false', '双语可以关掉')
  await bilingual.click()
  await page.waitForFunction(() => document.querySelectorAll('[data-translation][data-state="ready"]').length >= 2)
  assert.equal(await bilingual.getAttribute('aria-pressed'), 'true', '再次打开立刻恢复译文（内存里的结果还在）')

  // 缓存：刷新后再回到末页，同样的段落不再打网络
  const beforeReload = calls.filter((q) => EN_BLOCKS.some((block) => block.text === q)).length
  await page.reload()
  await viewport.waitFor()
  assert.equal(await viewport.getAttribute('data-mode'), 'paged')
  await viewport.focus()
  await page.keyboard.press('End')
  await page.waitForFunction(() => document.querySelectorAll('[data-translation][data-state="ready"]').length >= 2)
  await page.waitForTimeout(400)
  const afterReload = calls.filter((q) => EN_BLOCKS.some((block) => block.text === q)).length
  assert.equal(afterReload, beforeReload, '译文命中本机缓存，刷新后不再打网络')
  assert.equal(await bilingual.getAttribute('aria-pressed'), 'true', '双语开关刷新后保留')

  await page.screenshot({ path: join(tmpdir(), 'bookdesk-bilingual-reader.png') })
  console.log('✓ 双语翻译：译文在原文之下、中文不翻、译文不可批注、入场不推走位置、缓存命中不打网络')
}

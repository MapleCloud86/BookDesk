/* 诊断工具：在真实浏览器 DOM 里运行 src/modules/library/importers/epub.ts，
   对磁盘上的真实 epub 做「目录 / 图片」验收对比。

   用法：
     node scripts/epub-verify.mjs <file.epub> [...]
     EPUB_LIST=/tmp/corpus.txt node scripts/epub-verify.mjs      # 每行一个路径
     EPUB_TARGET=.verify/other-epub.ts  node scripts/epub-verify.mjs   # 对比另一份实现
     EPUB_JSON=/tmp/out.json             node scripts/epub-verify.mjs   # 落盘结果
*/
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { readFileSync, readdirSync, writeFileSync, rmSync, statSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, basename } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
mkdirSync(join(root, '.verify'), { recursive: true })
const entry = join(root, '.verify/epub-entry.ts')
const outfile = join(root, '.verify/epub-bundle.js')
const TARGET = process.env.EPUB_TARGET ?? 'src/modules/library/importers/epub.ts'

writeFileSync(
  entry,
  `import { unzipSync } from 'fflate'
import { epubImporter } from '../${TARGET}'
// 由脚本生成：在无头浏览器里跑真实导入器

const XLINK = 'http://www.w3.org/1999/xlink'

function resolveZipPath(baseDir: string, href: string) {
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : []
  for (const seg of href.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.' && seg !== '') parts.push(seg)
  }
  return parts.join('/')
}

function hash(bytes: Uint8Array) {
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619) >>> 0
    h2 = Math.imul(h2 + bytes[i] + i, 2246822519) >>> 0
  }
  return h1.toString(16) + '-' + h2.toString(16) + '-' + bytes.length
}
/** SVG 在应用里是按文本内联的，这里也按文本哈希，两边才对得上 */
function hashImage(bytes: Uint8Array, mime: string) {
  if (/svg/i.test(mime)) {
    const text = new TextDecoder().decode(bytes)
    const enc = new TextEncoder().encode(text)
    return hash(enc) + '-svg'
  }
  return hash(bytes)
}
function mimeOfPath(p: string) {
  return /\.[a-z0-9]+$/i.test(p) ? (/svg$/i.test(p) ? 'image/svg+xml' : 'image/*') : ''
}

function opfOf(files: Record<string, Uint8Array>) {
  const container = new DOMParser().parseFromString(new TextDecoder().decode(files['META-INF/container.xml']), 'application/xml')
  const opfPath = container.getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path') ?? ''
  const opf = new DOMParser().parseFromString(new TextDecoder().decode(files[opfPath]), 'application/xml')
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const items = Array.from(opf.getElementsByTagNameNS('*', 'item')).map((el) => ({
    id: el.getAttribute('id') ?? '',
    href: el.getAttribute('href') ?? '',
    media: el.getAttribute('media-type') ?? '',
    props: el.getAttribute('properties') ?? '',
  }))
  const spine = opf.getElementsByTagNameNS('*', 'spine')[0]
  const idrefs = spine ? Array.from(spine.getElementsByTagNameNS('*', 'itemref')).map((e) => e.getAttribute('idref') ?? '') : []
  return { opfPath, opf, base, items, idrefs }
}

/** 书自己声明的目录（nav 优先，其次 ncx），作为验收基准 */
function expectedToc(files: Record<string, Uint8Array>, m: ReturnType<typeof opfOf>) {
  const dec = new TextDecoder()
  const navItem =
    m.items.find((i) => i.props.split(/\\s+/).includes('nav')) ??
    m.items.find((i) => i.media === 'application/xhtml+xml' && /nav|toc/i.test(i.href))
  const ncxItem = m.items.find((i) => i.media === 'application/x-dtbncx+xml' || /\\.ncx$/i.test(i.href))
  const out: { source: string; titles: string[] } = { source: 'none', titles: [] }
  if (navItem && files[resolveZipPath(m.base, navItem.href)]) {
    const doc = new DOMParser().parseFromString(dec.decode(files[resolveZipPath(m.base, navItem.href)]), 'text/html')
    const navs = Array.from(doc.querySelectorAll('nav'))
    const nav = navs.find((n) => /toc/i.test(n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? '')) ?? navs[0]
    if (nav) {
      out.source = 'nav'
      out.titles = Array.from(nav.querySelectorAll('a')).map((a) => a.textContent?.trim() ?? '').filter(Boolean)
    }
  }
  if (out.titles.length === 0 && ncxItem && files[resolveZipPath(m.base, ncxItem.href)]) {
    const doc = new DOMParser().parseFromString(dec.decode(files[resolveZipPath(m.base, ncxItem.href)]), 'application/xml')
    out.source = 'ncx'
    // 只数 navMap 里的 navPoint（有些书 ncx 里还塞了 pageList 等，用 navLabel 会多算）。
    // 标题为空也照样算一条——导入器会给它按目标位置取名。
    const navMap = doc.getElementsByTagNameNS('*', 'navMap')[0]
    out.titles = navMap
      ? Array.from(navMap.getElementsByTagNameNS('*', 'navPoint')).map(
          (p) => p.getElementsByTagNameNS('*', 'navLabel')[0]?.textContent?.trim() ?? '',
        )
      : []
  }
  return out
}

/** 书里正文真正引用了几张图，以及这些图的字节哈希 */
function expectedImages(files: Record<string, Uint8Array>, m: ReturnType<typeof opfOf>) {
  const dec = new TextDecoder()
  const manifest = new Map(m.items.map((i) => [i.id, i.href]))
  let refs = 0
  const hashes = new Set<string>()
  const unreachable: string[] = []
  for (const idref of m.idrefs) {
    const href = manifest.get(idref)
    if (!href) continue
    const path = resolveZipPath(m.base, href)
    const bytes = files[path]
    if (!bytes) continue
    const chapterDir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
    const doc = new DOMParser().parseFromString(dec.decode(bytes), 'text/html')
    const srcs: string[] = []
    doc.querySelectorAll('img').forEach((n) => srcs.push(n.getAttribute('src') ?? ''))
    doc.querySelectorAll('image').forEach((n) =>
      srcs.push(n.getAttributeNS(XLINK, 'href') ?? n.getAttribute('xlink:href') ?? n.getAttribute('href') ?? ''),
    )
    for (const src of srcs) {
      if (!src) continue
      refs++
      const p = resolveZipPath(chapterDir, decodeURIComponentSafe(src))
      // SVG 在应用里按文本内联，参考侧也必须按文本哈希，否则会对不上
      if (files[p]?.length) hashes.add(hashImage(files[p], mimeOfPath(p)))
      else unreachable.push(path.replace(/^.*\\//, '') + ' -> ' + src)
    }
  }
  return { refs, uniqueHashes: [...hashes], unreachable: unreachable.slice(0, 3) }
}

function decodeURIComponentSafe(s: string) {
  try { return decodeURIComponent(s) } catch { return s.replace(/%20/g, ' ') }
}

;(globalThis as any).analyze = async (bytes: Uint8Array, name: string) => {
  const files = unzipSync(bytes)
  const m = opfOf(files)
  const expected = { toc: expectedToc(files, m), images: expectedImages(files, m) }

  const dropLog: string[] = []
  ;(globalThis as any).__epubDrops = dropLog
  const t0 = performance.now()
  let book: any = null
  let error: string | null = null
  try {
    book = await epubImporter.import(new File([bytes], name, { type: 'application/epub+zip' }))
  } catch (e) {
    error = String(e)
  }
  const ms = Math.round(performance.now() - t0)
  const blocks = book?.blocks ?? []
  const figures = blocks.filter((b: any) => b.type === 'figure')
  const withImage = figures.filter((f: any) => f.image)

  // 导出插图按字节哈希对账：能对上「书里引用过的图」的算命中
  const expectedHashes = new Set(expected.images.uniqueHashes)
  const hitHashes = new Set<string>()
  let svgWrapped = 0
  for (const f of withImage) {
    const image = String(f.image)
    const b64 = image.slice(image.indexOf(',') + 1)
    const raw = atob(b64)
    const arr = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
    // 应用里 SVG 是按文本内联的，参考侧也按文本哈希，两边才对得上
    const isSvg = image.startsWith('data:image/svg+xml')
    if (isSvg) svgWrapped++
    const h = isSvg ? hash(arr) + '-svg' : hash(arr)
    if (expectedHashes.has(h)) hitHashes.add(h)
  }

  const dropKinds = { bytes: 0, budget: 0 }
  for (const d of dropLog) {
    if (d.startsWith('bytes:')) dropKinds.bytes++
    else if (d.startsWith('budget:')) dropKinds.budget++
  }
  return {
    error,
    ms,
    dropKinds,
    dropBudgetSample: dropLog.filter((d) => d.startsWith('budget:')).slice(0, 3),
    opfPath: m.opfPath,
    spineCount: m.idrefs.length,
    outlineLen: book?.outline?.length ?? 0,
    outline: (book?.outline ?? []).map((o: any) => '  '.repeat(Math.max(0, o.level - 1)) + o.title),
    outlineLevels: (book?.outline ?? []).map((o: any) => o.level),
    blocks: blocks.length,
    headings: blocks.filter((b: any) => b.type === 'heading').length,
    figures: figures.length,
    withImage: withImage.length,
    svgWrapped,
    emptyCaption: figures.filter((f: any) => !f.caption).length,
    bytes: withImage.reduce((n: number, f: any) => n + String(f.image).length, 0),
    expectedToc: expected.toc,
    expectedUniqueImages: expectedHashes.size,
    hitImages: hitHashes.size,
    unreachable: expected.images.unreachable,
  }
}
`,
)

await build({ entryPoints: [entry], bundle: true, format: 'iife', target: 'es2022', outfile, logLevel: 'error' })
const bundleJs = readFileSync(outfile, 'utf8')

function findChromium() {
  const base = join(process.env.HOME ?? '', 'Library/Caches/ms-playwright')
  const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort()
  const root = join(base, dirs[dirs.length - 1])
  const sub = readdirSync(root).find((d) => d.startsWith('chrome-mac'))
  return join(root, sub, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
}

const files = process.env.EPUB_LIST
  ? readFileSync(process.env.EPUB_LIST, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
  : process.argv.slice(2)

let browser = await chromium.launch({ executablePath: findChromium() })
const attachLogging = (p) => {
  p.on('pageerror', (e) => console.error('[pageerror]', e.message))
  p.on('console', (m) => m.type() === 'error' && console.error('[page]', m.text()))
}
let page = await browser.newPage()
attachLogging(page)
await page.setContent('<html><body></body></html>')
if (process.env.EPUB_IMAGE_BUDGET) {
  await page.addInitScript(`window.__SHUAN_EPUB_IMAGE_BUDGET = ${Number(process.env.EPUB_IMAGE_BUDGET)}`)
}
await page.addScriptTag({ content: bundleJs })

const verbose = process.env.VERBOSE === '1'
const results = []
let okToc = 0
let okImg = 0
let pageErrors = 0

/** 大书会把页面内存顶起来：小批换页，必要时重启浏览器 */
const BATCH = Number(process.env.EPUB_BATCH ?? 12)
/** 超过这个体积的书跳过（几十万张图的书会把渲染进程撑爆，也不是本次修复的目标） */
const MAX_BYTES = Number(process.env.EPUB_MAX_BYTES ?? 80_000_000)
let processed = 0

async function freshPage() {
  try {
    await page.close()
  } catch {
    /* 已经关了 */
  }
  page = await browser.newPage()
  attachLogging(page)
  await page.setContent('<html><body></body></html>')
  if (process.env.EPUB_IMAGE_BUDGET) {
    await page.addInitScript(`window.__SHUAN_EPUB_IMAGE_BUDGET = ${Number(process.env.EPUB_IMAGE_BUDGET)}`)
  }
  await page.addScriptTag({ content: bundleJs })
}

for (const file of files) {
  if (processed > 0 && processed % BATCH === 0) {
    await freshPage()
  }
  processed++

  let size = 0
  try {
    size = statSync(file).size
  } catch {
    console.log(`! ${basename(file)} 读取失败`)
    continue
  }
  if (size > MAX_BYTES) {
    console.log(`~ ${basename(file)} 跳过（${(size / 1_000_000).toFixed(0)}MB，超出批量验收上限）`)
    results.push({ file: basename(file), skipped: true, size })
    continue
  }

  let r
  try {
    const base64 = readFileSync(file).toString('base64')
    r = await page.evaluate(
      async ({ base64, name }) => {
        const bin = atob(base64)
        const arr = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
        return await globalThis.analyze(arr, name)
      },
      { base64, name: basename(file) },
    )
  } catch (e) {
    const msg = String(e).slice(0, 120)
    console.log(`! ${basename(file)} 浏览器侧失败: ${msg}`)
    pageErrors++
    results.push({ file, crashed: true, error: msg })
    try {
      await page.reload()
      await page.setContent('<html><body></body></html>')
      await page.addScriptTag({ content: bundleJs })
    } catch {
      console.log('  浏览器已退出，重新启动')
      try {
        await browser.close()
      } catch {
        /* ignore */
      }
      browser = await chromium.launch({ executablePath: findChromium() })
      await freshPage()
    }
    continue
  }

  const expTitles = r.expectedToc.titles
  const tocMatch = expTitles.length === 0 ? r.outlineLen > 0 : sameList(expTitles, r.outline.map((s) => s.trim()))
  const imgRate = r.expectedUniqueImages === 0 ? 1 : r.hitImages / r.expectedUniqueImages
  if (tocMatch) okToc++
  if (imgRate > 0.999) okImg++
  results.push({ file: basename(file), tocMatch, imgRate, ...r })

  console.log(`${tocMatch && imgRate > 0.999 && !r.error ? '✓' : '✗'} ${basename(file)}`)
  console.log(
    `    目录 ${tocMatch ? '一致' : '不一致'} 导出=${r.outlineLen} 书中=${expTitles.length} (${r.expectedToc.source}) | ` +
      `图片 命中=${r.hitImages}/${r.expectedUniqueImages} (${(imgRate * 100).toFixed(0)}%) 正文引用=${r.expectedImages?.refs ?? '?'} 图块=${r.figures} 带图=${r.withImage} SVG包装=${r.svgWrapped} | ` +
      `块=${r.blocks} 标题=${r.headings} 目录层级=${[...new Set(r.outlineLevels)].join('/')} ${r.ms}ms`,
  )
  if (r.error) console.log(`    ERROR ${r.error}`)
  if (r.unreachable?.length) console.log(`    引用不到的文件: ${JSON.stringify(r.unreachable)}`)
  if (verbose) {
    console.log(`    书中目录: ${JSON.stringify(expTitles.slice(0, 10))}`)
    console.log(`    导出目录: ${JSON.stringify(r.outline.slice(0, 10))}`)
  }
}

function sameList(a, b) {
  if (a.length !== b.length) return false
  return a.every((x, i) => x.trim() === b[i].trim())
}

console.log(`\n目录一致 ${okToc}/${files.length} · 图片满覆盖 ${okImg}/${files.length}`)
if (process.env.EPUB_JSON) writeFileSync(process.env.EPUB_JSON, JSON.stringify(results, null, 2))
rmSync(entry, { force: true })
rmSync(outfile, { force: true })
await browser.close()
process.exit(okToc === files.length && okImg === files.length ? 0 : 1)

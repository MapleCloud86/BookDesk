import { presentationReader } from './presentation'
import { unzipSync } from 'fflate'
import type { Block, OutlineItem } from '@/platform/contracts'
import type { BookImporter, ImportedBook } from '../types'
import { deriveCover } from '../books'

/* ============================================================
   EPUB 导入器：解包 zip → 解析 OPF 元数据 + 封面 → 抽取章节

   结构要点（按图书实际形态取舍，不追求完整实现 EPUB 规范）：
   · 目录以书自己声明的 nav / ncx 为准（含层级与锚点），
     只有两者都没有时才退回「按 spine 一章一条」。
   · 正文块与目录锚点共用一套 blockId 命名：带 id 的元素在
     walkSections 里统一注册锚点，目录跳转因此能落到具体小节。
   · 插图覆盖 <img src>、<image xlink:href>（SVG 包装）、以及
     「段落里只有一张图」这类破碎排版——旧实现把它们当段落文本丢掉。
   ============================================================ */

/** 单张图最大内联体积（base64 字符数，约 6MB 原始图） */
const MAX_IMAGE_CHARS = 8_000_000
/**
 * 全书内联插图总预算（base64 字符数，约 54MB 原始图）。
 * 正文与插图都要写进本地库（见 README「浏览状态默认记住」），一本图多的画册
 * 能轻松堆到几百 MB；超预算后剩余的插图只留图注占位——宁可少数几页缺图，
 * 也不能让整本书写不进库。
 * 可用 window.__SHUAN_EPUB_IMAGE_BUDGET 覆盖（验收脚本用它量预算对覆盖率的影响）。
 */
const IMAGE_BUDGET_CHARS = Number(
  (globalThis as { __SHUAN_EPUB_IMAGE_BUDGET?: number }).__SHUAN_EPUB_IMAGE_BUDGET ?? 72_000_000,
)
/** 目录最大深度：再深的层级压平到最后一级（阅读器只渲染 3 级标题，目录面板逐级缩进） */
const MAX_TOC_LEVEL = 6
const XLINK = 'http://www.w3.org/1999/xlink'

/* ---------------- zip 内容寻址 ---------------- */

/** href 里的转义：XML 实体（&amp; 等）与百分号编码都要还原再查表 */
function decodeHref(raw: string): string {
  let s = raw.trim().replace(/&amp;/gi, '&')
  try {
    s = decodeURIComponent(s)
  } catch {
    s = s.replace(/%20/g, ' ')
  }
  return s.replace(/\\/g, '/').replace(/^\.\//, '')
}

/** 归一化 zip 路径：统一分隔符、去 ./ 与重复斜杠、去首斜杠 */
function normalizePath(p: string): string {
  const parts: string[] = []
  for (const seg of decodeHref(p).split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/')
}

/** 大小写不敏感索引：不少书里 href 与 zip 条目名大小写不一致 */
function pathKey(p: string): string {
  return p.toLowerCase()
}

class ZipIndex {
  private byKey = new Map<string, { name: string; bytes: Uint8Array }>()

  constructor(files: Record<string, Uint8Array>) {
    for (const [name, bytes] of Object.entries(files)) {
      if (!bytes) continue
      const key = pathKey(normalizePath(name))
      if (!this.byKey.has(key)) this.byKey.set(key, { name, bytes })
    }
  }

  /** 按展开后的路径取文件（先精确、再大小写不敏感） */
  get(path: string): Uint8Array | undefined {
    const norm = normalizePath(path)
    return this.byKey.get(pathKey(norm))?.bytes ?? this.byKey.get(norm)?.bytes
  }

  has(path: string): boolean {
    return this.get(path) !== undefined
  }

  text(path: string): string | undefined {
    const bytes = this.get(path)
    return bytes ? decodeText(bytes) : undefined
  }
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mime || 'image/jpeg'};base64,${btoa(binary)}`
}

/* ---------------- 编码与小工具 ---------------- */

/** 文本解码：优先按声明的 charset，声明缺失或不支持时退回 UTF-8 */
function decodeText(bytes: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 512))
  const declared =
    /<\?xml[^>]*encoding=["']([\w.-]+)["']/i.exec(head)?.[1] ??
    /charset=["']?([\w.-]+)/i.exec(head)?.[1] ??
    ''
  if (declared && !/^utf-?8$/i.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes)
    } catch {
      /* 不支持的编码名，回退 UTF-8 */
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

/** 解析 XML：去掉首尾空白与 BOM，失败时返回 null（调用方按「没有这个文件」处理） */
function parseXml(text: string | undefined): Document | null {
  if (!text) return null
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'application/xml')
  if (doc.querySelector('parsererror')) return null
  return doc
}

function parseHtml(text: string): Document {
  return new DOMParser().parseFromString(text, 'text/html')
}

/**
 * 解析章节文档。
 *
 * 为什么不能一律按 text/html 解：XHTML 里的自闭合标签在 HTML 里不是自闭合——
 * 一份 `<head><script src="kobo.js"/></head>` 会让 HTML 解析器认为 `<script>`
 * 一直没闭合，把后面整篇正文吃进脚本节点，body 读出来是空的（实测整本书
 * 只能抽到一个「未能抽取正文」占位块）。所以：
 *   · 文档自称 XHTML（XML 声明 / xhtml 命名空间）且 XML 能解通时走 XML；
 *   · 发布工具产出非法 XHTML 时 XML 会失败，退回 HTML；
 *   · 两条路都留个兜底：body 里什么都没有就换另一种解析器再试一次。
 */
function parseChapter(text: string): Document {
  const clean = text.replace(/^\uFEFF/, '')
  const looksXhtml = /^\s*<\?xml/i.test(clean) || /xmlns=["']http:\/\/www\.w3\.org\/1999\/xhtml/i.test(clean)
  const asXml = looksXhtml ? parseXml(clean) : null
  if (asXml?.body?.childNodes.length) return asXml
  const asHtml = parseHtml(clean)
  if (asHtml.body?.childNodes.length) return asHtml
  return asXml ?? asHtml
}

function dcText(opf: Document | null, localName: string): string {
  if (!opf) return ''
  const els = opf.getElementsByTagNameNS('*', localName)
  return els[0]?.textContent?.trim() ?? ''
}

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
}

function mimeFromName(path: string): string {
  const ext = path.split('?')[0].split('#')[0].split('.').pop()?.toLowerCase() ?? ''
  return EXT_MIME[ext] ?? ''
}

/** 按magic bytes 认图：扩展名缺失（有些书 href 结尾就是「.」）时靠这个兜底 */
function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp'
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp'
    }
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200)).trimStart()
  if (head.startsWith('<?xml') || head.startsWith('<svg')) return 'image/svg+xml'
  return ''
}

function isImagePath(path: string): boolean {
  return mimeFromName(path).startsWith('image/')
}

/** 段落里的碎图 alt 常写成这些占位词，当图注没意义 */
const PLACEHOLDER_ALT = /^(image|img|picture|photo|figure|illustration|图片|图像|插图|图|cover|image-placeholder)[-\d_.]*$/i

function captionOf(raw: string | null | undefined): string {
  const t = (raw ?? '').trim()
  if (!t || PLACEHOLDER_ALT.test(t)) return ''
  return t
}

/** 元素上取的 id → 可作为 #fragment 锚点（HTML id 可用性判断，宽松） */
function slugId(id: string): string {
  return id.replace(/[^0-9A-Za-z_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)
}

/* ---------------- xhtml → 内容块 ---------------- */

interface SectionResult {
  title: string
  blocks: Block[]
  /** 文中被注册为锚点的元素 id → 对应块 id（供目录 #fragment 定位） */
  anchors: Map<string, string>
}

/** 找出本元素所属的直系 text/image 子节点（不含嵌套块级容器） */
function ownNodes(el: Element, tags: Set<string>): Element[] {
  const out: Element[] = []
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toLowerCase()
    if (tags.has(tag)) out.push(child)
    else out.push(...ownNodes(child, tags))
  }
  return out
}

const TEXT_TAGS = new Set(['p', 'li', 'td', 'th', 'dt', 'dd', 'figcaption'])
const MEDIA_TAGS = new Set(['img', 'image', 'svg', 'video', 'audio'])

type ImageResolver = (src: string) => string | undefined

/**
 * 从 xhtml 抽取章节内容。
 * 关键点：
 * · 块级容器里的文本只在「没有块级子元素」时才单列成段落，避免与外层重复；
 * · <p> / <li> 里若混着 <img>（calibre 转换的书很常见），文本与图片都要留下；
 * · <image xlink:href> 与内联 <svg> 一并当插图处理。
 */
function htmlToBlocks(doc: Document, index: number, resolveImage: ImageResolver, externalCss = ''): SectionResult {
  const css = externalCss + '\n' + Array.from(doc.querySelectorAll('style')).map((el) => el.textContent || '').join('\n')
  doc.querySelectorAll('script, style, template').forEach((n) => n.remove())
  const presentation = presentationReader(css, doc)

  const blocks: Block[] = []
  const anchors = new Map<string, string>()
  let n = 0

  const newId = (el: Element | null): string => {
    const base = el?.getAttribute('id')?.trim()
    const slug = base ? slugId(base) : ''
    return slug ? `epub-s${index}-${slug}` : `epub-s${index}-b${n++}`
  }
  /** 建块并登记锚点：带 id 的元素可以被目录 #fragment 直接定位 */
  const push = (el: Element | null, block: Block): void => {
    const hints = el && block.type === 'paragraph' ? presentation(el, block.text) : undefined
    blocks.push(hints ? { ...block, presentation: hints } : block)
    const domId = el?.getAttribute('id')?.trim()
    if (domId && !anchors.has(domId)) anchors.set(domId, block.id)
  }

  /** 取 <img> / <image> / <svg> 的内联图片 */
  const imageOf = (el: Element): string | undefined => {
    const tag = el.tagName.toLowerCase()
    if (tag === 'image' || tag === 'svg') {
      const leaf = tag === 'svg' ? el.querySelector('image') : el
      const href =
        leaf?.getAttributeNS(XLINK, 'href') ??
        leaf?.getAttribute('xlink:href') ??
        leaf?.getAttribute('href') ??
        leaf?.getAttribute('src') ??
        ''
      return href ? resolveImage(href) : undefined
    }
    // <img>：src 之外兼容 data-src（懒加载）与 srcset
    const src =
      el.getAttribute('src') ??
      el.getAttribute('data-src') ??
      el.getAttribute('data-original') ??
      (el.getAttribute('srcset') ?? '').split(',')[0]?.trim().split(/\s+/)[0] ??
      ''
    return src ? resolveImage(src) : undefined
  }

  const pushFigure = (el: Element, image: string | undefined, caption: string): void => {
    if (!image) {
      if (caption) push(el, { id: newId(el), type: 'paragraph', text: caption })
      return
    }
    push(el, { id: newId(el), type: 'figure', caption, image })
  }

  /** 取最近的图注：<figure><figcaption> 优先，其次同容器的 figcaption */
  const captionFor = (el: Element, raw: string | null | undefined): string => {
    const own = captionOf(raw)
    if (own) return own
    const holder = el.closest('figure, picture, div') ?? el.parentElement
    return captionOf(holder?.querySelector('figcaption')?.textContent)
  }

  const walk = (root: Element, listDepth: number): void => {
    // 文本节点与块级子元素按文档顺序交错处理
    for (const child of Array.from(root.childNodes)) {
      if (child.nodeType === 3) {
        const t = (child.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (t) blocks.push({ id: `epub-s${index}-b${n++}`, type: 'paragraph', text: t })
        continue
      }
      if (child.nodeType !== 1) continue
      const el = child as Element
      const tag = el.tagName.toLowerCase()

      if (tag === 'br' || tag === 'hr' || tag === 'wbr') continue

      // 标题：h1/h2 → 2 级，h3+ → 3 级（阅读器只渲染 3 级）
      if (/^h[1-6]$/.test(tag)) {
        const t = el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        if (!t) continue
        const src = Number(tag[1])
        const level: 1 | 2 | 3 = src <= 2 ? 2 : 3
        push(el, { id: newId(el), type: 'heading', level, text: t })
        continue
      }

      if (tag === 'img' || tag === 'image' || tag === 'svg') {
        pushFigure(el, imageOf(el), captionFor(el, el.getAttribute('alt') ?? el.getAttribute('title')))
        continue
      }

      if (tag === 'video' || tag === 'audio' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
        continue
      }

      // 引用 / 代码 / 预排版：整段取出；里面有插图就退回容器遍历，别把图吞掉
      if (tag === 'blockquote' || tag === 'pre' || tag === 'code') {
        const media = ownNodes(el, MEDIA_TAGS)
        if (media.length > 0) {
          walk(el, listDepth)
          continue
        }
        const t = el.textContent?.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() ?? ''
        if (t) {
          push(el, tag === 'blockquote' ? { id: newId(el), type: 'quote', text: t } : { id: newId(el), type: 'paragraph', text: t })
        }
        continue
      }

      // 列表：<li> 拆成条目，嵌套列表降一级读作子条目
      if (tag === 'ul' || tag === 'ol' || tag === 'dl') {
        const ordered = tag === 'ol'
        const items: string[] = []
        for (const li of Array.from(el.children)) {
          const liTag = li.tagName.toLowerCase()
          if (liTag !== 'li' && liTag !== 'dt' && liTag !== 'dd') continue
          const clone = li.cloneNode(true) as Element
          clone.querySelectorAll('ul, ol, dl').forEach((nested) => nested.remove())
          const t = clone.textContent?.replace(/\s+/g, ' ').trim() ?? ''
          if (t) items.push(t)
        }
        if (items.length > 0) push(el, { id: newId(el), type: 'list', ordered, items })
        // 嵌套列表里的图片：单独遍历一次，别把插图丢掉
        el.querySelectorAll('li img, li image, li svg, dd img').forEach((img) => {
          pushFigure(img, imageOf(img), captionFor(img, img.getAttribute('alt')))
        })
        if (listDepth > 2) continue
        el.querySelectorAll(':scope > li > ul, :scope > li > ol, :scope > dd > dl').forEach((nested) =>
          walk(nested as Element, listDepth + 1),
        )
        continue
      }

      if (TEXT_TAGS.has(tag)) {
        const media = ownNodes(el, MEDIA_TAGS)
        // 只装图片的段落：整段当插图（旧实现把它当段落文本，图直接消失）
        if (media.length > 0 && !(el.textContent ?? '').trim()) {
          for (const m of media) pushFigure(m, imageOf(m), captionFor(m, m.getAttribute('alt')))
          continue
        }
        // 图文混排：先出文本，图片按位置补在块后面
        const t = el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        if (t && tag !== 'figcaption') push(el, { id: newId(el), type: 'paragraph', text: t })
        for (const m of media) pushFigure(m, imageOf(m), captionFor(m, m.getAttribute('alt')))
        continue
      }

      // 其它容器（div / section / article / figure / picture / center …）：
      // 内部还有块级元素就继续下钻；只含文字就整段收成一段
      const nestedBlocks = ownNodes(
        el,
        new Set([...TEXT_TAGS, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'blockquote', 'pre', 'code', ...MEDIA_TAGS]),
      )
      const text = el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      if (nestedBlocks.length === 0 && text) {
        push(el, { id: newId(el), type: 'paragraph', text })
        continue
      }
      walk(el, listDepth)
    }
  }

  if (doc.body) walk(doc.body, 0)

  const firstHeading = blocks.find((b) => b.type === 'heading') as
    | { text: string }
    | undefined
  const title =
    firstHeading?.text?.trim() ||
    doc.querySelector('title')?.textContent?.trim() ||
    `第 ${index + 1} 节`

  return { title, blocks, anchors }
}

/* ---------------- 目录（nav / ncx） ---------------- */

interface TocEntry {
  title: string
  /**
   * 候选展开路径（不含 #fragment），按可能性排序。
   * 规范要求 href 相对「声明它的那个文档」解析，但实际有些书（如 Sigil 的
   * nav 放在包目录之外）写成了相对包目录、甚至相对 zip 根——所以多给几个候选，
   * 谁真的落在 spine 里就用谁。
   */
  paths: string[]
  fragment: string
  level: number
}

interface RawNav {
  /** 允许为空：有些书（多为合集）ncx 里绝大多数 navLabel 是空的，靠目标位置取名 */
  title: string
  href: string
  depth: number
}

/** 从 <ol><li> 嵌套结构读出层级（nav / ncx 共用） */
function nestedListEntries(list: Element, depth: number, out: RawNav[]): void {
  for (const li of Array.from(list.children)) {
    if (li.tagName.toLowerCase() !== 'li') continue
    const direct = Array.from(li.children)
    const label = direct.find((c) => c.tagName.toLowerCase() === 'a')
    const spanLabel = direct.find((c) => c.tagName.toLowerCase() === 'span')
    const src = label?.getAttribute('href') ?? ''
    const title = (label?.textContent ?? spanLabel?.textContent ?? '').trim()
    if (src || title) out.push({ title, href: src, depth })
    for (const sub of direct) {
      const subTag = sub.tagName.toLowerCase()
      if (subTag === 'ol' || subTag === 'ul') nestedListEntries(sub, depth + 1, out)
    }
  }
}

/** EPUB3 nav 文档：epub:type="toc" 的 <nav>；缺失时退回文档里第一个 <nav> */
function readNavToc(text: string | undefined, bases: string[]): TocEntry[] | null {
  if (!text) return null
  const doc = parseHtml(text)
  const navs = Array.from(doc.querySelectorAll('nav'))
  if (navs.length === 0) return null
  const toc =
    navs.find((n) =>
      /(^|\s)toc(\s|$)/i.test(n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? ''),
    ) ?? navs[0]
  const list = toc.querySelector('ol, ul')
  if (!list) return null
  const raw: RawNav[] = []
  nestedListEntries(list, 1, raw)
  return toTocEntries(raw, bases)
}

/** EPUB2 ncx：navMap/navPoint 嵌套结构 */
function readNcxToc(text: string | undefined, bases: string[]): TocEntry[] | null {
  const doc = parseXml(text)
  if (!doc) return null
  const navMap = doc.getElementsByTagNameNS('*', 'navMap')[0]
  if (!navMap) return null
  const raw: RawNav[] = []
  const walkPoints = (parent: Element, depth: number): void => {
    for (const point of Array.from(parent.children)) {
      if (point.tagName.toLowerCase() !== 'navpoint' && point.localName !== 'navPoint') continue
      const label = point.getElementsByTagNameNS('*', 'navLabel')[0]
      const content = point.getElementsByTagNameNS('*', 'content')[0]
      raw.push({
        title: label?.textContent?.trim() ?? '',
        href: content?.getAttribute('src') ?? '',
        depth,
      })
      walkPoints(point, depth + 1)
    }
  }
  walkPoints(navMap, 1)
  return toTocEntries(raw, bases)
}

function toTocEntries(raw: RawNav[], bases: string[]): TocEntry[] {
  const out: TocEntry[] = []
  let lastPaths: string[] = []
  for (const nav of raw) {
    const level = Math.min(nav.depth, MAX_TOC_LEVEL)
    const href = nav.href.trim()
    if (!href) {
      // 只有分组标题、没有链接：跳过（阅读器目录项必须能跳转）
      continue
    }
    const [rawPath, fragment = ''] = href.split('#')
    const decoded = decodeHref(rawPath)
    const paths = rawPath
      ? [...new Set(bases.map((base) => normalizePath(`${base}${decoded}`)).filter(Boolean))]
      : lastPaths
    if (paths.length === 0) continue
    lastPaths = paths
    out.push({ title: nav.title, paths, fragment: decodeHref(fragment), level })
  }
  return out
}

/* ---------------- 导入主体 ---------------- */

export const epubImporter: BookImporter = {
  format: 'epub',
  name: 'EPUB 导入器',
  async import(file: File): Promise<ImportedBook> {
    const buf = new Uint8Array(await file.arrayBuffer())
    const files = unzipSync(buf)
    const zip = new ZipIndex(files)

    const containerText = zip.text('META-INF/container.xml')
    if (!containerText) throw new Error('不是有效的 EPUB（缺少 container.xml）')
    const container = parseXml(containerText)
    const rootfile =
      container?.getElementsByTagNameNS('*', 'rootfile')[0] ??
      container?.getElementsByTagName('rootfile')[0]
    const opfPath = normalizePath(rootfile?.getAttribute('full-path') ?? '')
    const opfText = opfPath ? zip.text(opfPath) : undefined
    if (!opfText) throw new Error('找不到 OPF 元数据文件')
    const opf = parseXml(opfText)
    if (!opf) throw new Error('OPF 元数据文件无法解析')
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''

    /* --- 元数据 --- */
    const title = dcText(opf, 'title')
    const author = dcText(opf, 'creator')
    const description = dcText(opf, 'description')
    const publisher = dcText(opf, 'publisher')
    const language = dcText(opf, 'language')
    const date = dcText(opf, 'date')
    const publishedYear = parseInt(date, 10) || undefined

    /* --- manifest / spine --- */
    interface Item {
      id: string
      href: string
      path: string
      media: string
      props: string
    }
    const items: Item[] = []
    const byId = new Map<string, Item>()
    for (const el of Array.from(opf.getElementsByTagNameNS('*', 'item'))) {
      const id = el.getAttribute('id') ?? ''
      const href = el.getAttribute('href') ?? ''
      if (!id || !href) continue
      const item: Item = {
        id,
        href,
        path: normalizePath(`${baseDir}${decodeHref(href)}`),
        media: el.getAttribute('media-type') ?? '',
        props: el.getAttribute('properties') ?? '',
      }
      items.push(item)
      byId.set(id, item)
    }
    /** 路径 → manifest 条目：判断媒体类型比看扩展名可靠（有些书 href 结尾是「.」） */
    const byPath = new Map<string, Item>()
    for (const item of items) {
      const key = pathKey(item.path)
      if (!byPath.has(key)) byPath.set(key, item)
    }
    /**
     * 判断一份资源的媒体类型：manifest 声明 → 扩展名 → magic bytes。
     * 有些书（多为 epub-gen 产出）的 manifest 不写 media-type，href 又以「.」结尾，
     * 这时只能靠文件头认图——认不出也按图处理，否则整本书的插图会全部消失。
     */
    const mimeOf = (path: string, bytes?: Uint8Array): string => {
      const item = byPath.get(pathKey(path))
      if (item?.media) return item.media
      const byName = mimeFromName(path)
      if (byName) return byName
      if (!bytes || bytes.length === 0) return ''
      const sniffed = sniffImageMime(bytes)
      if (sniffed) return sniffed
      return path.endsWith('.') ? 'image/jpeg' : ''
    }

    const looksLikeImage = (path: string, bytes: Uint8Array): boolean => {
      const mime = mimeOf(path, bytes)
      return /^image\//i.test(mime) || sniffImageMime(bytes).startsWith('image/')
    }

    const spineEl = opf.getElementsByTagNameNS('*', 'spine')[0] ?? opf.getElementsByTagName('spine')[0]
    const idrefs = spineEl
      ? Array.from(spineEl.getElementsByTagNameNS('*', 'itemref'))
          .map((el) => el.getAttribute('idref'))
          .filter((x): x is string => !!x)
      : []

    /* --- 封面：EPUB2 meta[cover] → EPUB3 properties="cover-image" → 常见 id / 文件名 → spine 里的封面页 --- */
    let coverId = ''
    for (const m of Array.from(opf.getElementsByTagNameNS('*', 'meta'))) {
      if ((m.getAttribute('name') ?? '').toLowerCase() === 'cover' && m.getAttribute('content')) {
        coverId = m.getAttribute('content') ?? ''
        break
      }
    }
    const coverItem =
      (coverId ? byId.get(coverId) : undefined) ??
      items.find((i) => i.props.split(/\s+/).includes('cover-image')) ??
      items.find((i) => i.id === 'cover-image') ??
      items.find((i) => i.id === 'cover') ??
      items.find((i) => /cover/i.test(i.path) && (i.media.startsWith('image/') || isImagePath(i.path)))

    let coverImage: string | undefined
    if (coverItem) {
      const bytes = zip.get(coverItem.path)
      if (bytes && bytes.length > 0 && looksLikeImage(coverItem.path, bytes)) {
        coverImage = bytesToDataUrl(bytes, mimeOf(coverItem.path, bytes))
      }
    }

    /* --- 正文：按 spine 顺序抽取 --- */
    const blocks: Block[] = []
    /** 用于插图内联的预算与去重 */
    let imageChars = 0
    const imageCache = new Map<string, string | undefined>()

    const inlineImage = (path: string): string | undefined => {
      const cached = imageCache.get(path)
      if (cached !== undefined || imageCache.has(path)) return cached
      const bytes = zip.get(path)
      if (!bytes || bytes.length === 0 || !looksLikeImage(path, bytes)) {
        imageCache.set(path, undefined)
        return undefined
      }
      const kind = mimeOf(path, bytes)
      // SVG 只是个壳（内嵌位图）时，直接把位图交出去，减少一层 base64 嵌套
      if (kind === 'image/svg+xml') {
        const svg = decodeText(bytes)
        const embedded = /data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]{64,})/i.exec(svg)
        const inner = embedded?.[2]
        if (inner && inner.length <= MAX_IMAGE_CHARS) {
          const dataUrl = `data:${embedded[1]};base64,${inner}`
          imageChars += dataUrl.length
          imageCache.set(path, dataUrl)
          return dataUrl
        }
      }
      const dataUrl = bytesToDataUrl(bytes, kind)
      if (dataUrl.length > MAX_IMAGE_CHARS || imageChars + dataUrl.length > IMAGE_BUDGET_CHARS) {
        imageCache.set(path, undefined)
        return undefined
      }
      imageChars += dataUrl.length
      imageCache.set(path, dataUrl)
      return dataUrl
    }

    /** 章节路径 → 该章首个块 id 与锚点表（目录解析用） */
    const sectionStart = new Map<string, string>()
    const sectionAnchors = new Map<string, Map<string, string>>()
    const firstBlockByPath = new Map<string, string>()

    idrefs.forEach((idref, i) => {
      const item = byId.get(idref)
      if (!item) return
      const path = item.path
      const bytes = zip.get(path)
      if (!bytes) return
      const media = item.media || mimeOf(path, bytes)
      // 只吃 XHTML/HTML 文档；ncx、音频等不进正文
      if (media && !/x?html/i.test(media) && !/xml/i.test(media)) return
      if (!media && !/\.x?html?$/i.test(path)) return

      const chapterDir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
      const chapter = parseChapter(decodeText(bytes))
      const { blocks: chapterBlocks, anchors } = htmlToBlocks(
        chapter,
        i,
        (src) => {
          const raw = src.trim()
          if (!raw || /^data:/i.test(raw)) return /^data:image\//i.test(raw) ? raw : undefined
          return inlineImage(normalizePath(`${chapterDir}${decodeHref(raw)}`))
        },
        Array.from(chapter.querySelectorAll('link[rel~="stylesheet"]')).map((link) => {
          const href = link.getAttribute('href') || ''
          return zip.text(normalizePath(`${chapterDir}${decodeHref(href)}`)) || ''
        }).join('\n'),
      )
      if (chapterBlocks.length === 0) return

      if (!firstBlockByPath.has(pathKey(path))) {
        // spine 里同一文件出现多次（罕见）：锚点只取第一次
        firstBlockByPath.set(pathKey(path), path)
        sectionStart.set(pathKey(path), chapterBlocks[0].id)
        sectionAnchors.set(pathKey(path), anchors)
      }
      blocks.push(...chapterBlocks)
    })

    /* --- 目录：nav → ncx → spine 兜底 --- */
    const navItem =
      items.find((i) => i.props.split(/\s+/).includes('nav')) ??
      items.find((i) => /^application\/xhtml\+xml$/i.test(i.media) && /nav|toc/i.test(i.path))
    const ncxItem =
      (spineEl?.getAttribute('toc') ? byId.get(spineEl.getAttribute('toc') ?? '') : undefined) ??
      items.find((i) => /dtbncx/i.test(i.media)) ??
      items.find((i) => /\.ncx$/i.test(i.path))

    /**
     * href 的解析基址：先按声明它的文档所在目录（规范的解析方式），
     * 再退回 OPF 所在目录（有些书把 nav 放在包目录外、href 却按包目录写）。
     */
    const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '')
    const basesFor = (declarer: string | undefined) =>
      [...new Set([declarer ? dirOf(declarer) : '', baseDir, ''])]

    let tocEntries: TocEntry[] | null = readNavToc(
      navItem ? zip.text(navItem.path) : undefined,
      basesFor(navItem?.path),
    )
    if (!tocEntries || tocEntries.length === 0) {
      tocEntries = readNcxToc(ncxItem ? zip.text(ncxItem.path) : undefined, basesFor(ncxItem?.path))
    }

    // 按 OPF 里的顺序（spine 顺序）：扉页 / 版权页 / 目录页这类不产出正文的文档，
    // 目录里指向它们的条目要顺着 spine 落到最近的「有内容的下一节」，
    // 否则一本正常书的目录会因为头几条指向封面而整片消失。
    const spineOrder = idrefs.map((idref) => pathKey(byId.get(idref)?.path ?? '')).filter(Boolean)

    const outline: OutlineItem[] = []
    /**
     * 把目录条目落到具体块：
     * 精确定位失败时退回「spine 顺序上最近的下一节有内容的文档」，
     * 再不行才退回上一节——这样坏链不会连带把整本目录清空。
     */
    const resolveTarget = (entry: TocEntry): { blockId: string; lastKey: string } | null => {
      // 逐个候选路径试：命中 spine 里的正文文档就用它
      let key = ''
      for (const candidate of entry.paths) {
        const ck = pathKey(candidate)
        if (sectionStart.has(ck)) {
          key = ck
          break
        }
        const suffix = [...sectionStart.keys()].find((k) => k.endsWith(`/${ck}`))
        if (suffix) {
          key = suffix
          break
        }
        if (!key && spineOrder.includes(ck)) key = ck
      }
      let hitKey = sectionStart.has(key) ? key : ''

      if (!hitKey) {
        const at = spineOrder.indexOf(key)
        if (at >= 0) {
          for (let i = at; i < spineOrder.length; i++) {
            if (sectionStart.has(spineOrder[i])) {
              hitKey = spineOrder[i]
              break
            }
          }
          if (!hitKey) for (let i = at; i >= 0; i--) {
            if (sectionStart.has(spineOrder[i])) {
              hitKey = spineOrder[i]
              break
            }
          }
        }
      }
      if (!hitKey) return null

      const anchors = sectionAnchors.get(hitKey)
      const blockId = (entry.fragment ? anchors?.get(entry.fragment) : undefined) ?? sectionStart.get(hitKey)!
      return { blockId, lastKey: hitKey }
    }

    /** 块 id → 正文文本：目录没给名字时拿它当条目名 */
    const blockText = new Map<string, string>()
    for (const b of blocks) {
      if (b.type === 'heading' || b.type === 'paragraph' || b.type === 'quote') blockText.set(b.id, b.text)
      else if (b.type === 'figure') blockText.set(b.id, b.caption)
    }

    if (tocEntries && tocEntries.length > 0) {
      let lastKey = ''
      let lastTitle = ''
      tocEntries.forEach((entry, idx) => {
        const target = resolveTarget(entry) ?? (lastKey ? { blockId: sectionStart.get(lastKey)!, lastKey } : null)
        if (!target) return
        lastKey = target.lastKey
        // 标题优先级：目录自己写的 → 目标正文的标题/首段 → 上一条的标题
        const title =
          entry.title.trim() ||
          blockText.get(target.blockId)?.trim().slice(0, 80) ||
          lastTitle ||
          `第 ${idx + 1} 节`
        lastTitle = title
        outline.push({
          id: `epub-o-${idx}`,
          level: Math.min(entry.level, MAX_TOC_LEVEL),
          title,
          blockId: target.blockId,
        })
      })
    }

    // 目录缺失（或被全部解析失败）时退回 spine：每章一条
    if (outline.length === 0) {
      const seen = new Set<string>()
      idrefs.forEach((idref, i) => {
        const item = byId.get(idref)
        if (!item) return
        const key = pathKey(item.path)
        if (seen.has(key) || !sectionStart.has(key)) return
        seen.add(key)
        const blockId = sectionStart.get(key)!
        const head = blocks.find((b) => b.id === blockId)
        outline.push({
          id: `epub-o-${i}`,
          level: 1,
          title: (head && 'text' in head ? head.text : '')?.trim() || `第 ${outline.length + 1} 节`,
          blockId,
        })
      })
    }

    if (blocks.length === 0) {
      blocks.push({ id: 'epub-empty', type: 'paragraph', text: '（未能抽取正文，仍可作为元数据入库。）' })
    }

    // 封面兜底：没有独立封面图时，用正文里第一张图（很多书封面就是首页那张）
    if (!coverImage) {
      const firstFigure = blocks.find((b) => b.type === 'figure' && b.image) as { image?: string } | undefined
      if (firstFigure?.image) coverImage = firstFigure.image
    }

    const derived = deriveCover(title || file.name)

    return {
      title: title || file.name.replace(/\.epub$/i, ''),
      author: author || '佚名',
      description,
      publisher,
      publishedYear,
      language,
      cover: {
        color: derived.color,
        glyph: derived.glyph,
        ...(coverImage ? { image: coverImage } : {}),
      },
      blocks,
      outline,
      file: { name: file.name, size: file.size, mime: file.type || 'application/epub+zip' },
    }
  },
}

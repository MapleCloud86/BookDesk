import { unzipSync } from 'fflate'
import type { Block, OutlineItem } from '@/platform/contracts'
import type { BookImporter, ImportedBook } from '../types'
import { deriveCover } from '../books'

/* ============================================================
   EPUB 导入器：解包 zip → 解析 OPF 元数据 + 封面 → 抽取章节
   ============================================================ */

/**
 * 把 OPF 内的相对 href 解析为 zip 内的完整路径。
 * baseDir 形如 'OEBPS/'（OPF 所在目录，含尾部斜杠；根目录为 ''）。
 */
function resolvePath(baseDir: string, href: string): string {
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : []
  for (const seg of href.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.' && seg !== '') parts.push(seg)
  }
  return parts.join('/')
}

/** Uint8Array → data URL（用于封面持久化） */
function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mime || 'image/jpeg'};base64,${btoa(binary)}`
}

function dcText(opf: Document, localName: string): string {
  const els = opf.getElementsByTagNameNS('*', localName)
  return els[0]?.textContent?.trim() ?? ''
}

function guessImageMime(src: string): string {
  const ext = src.split('?')[0].split('#')[0].split('.').pop()?.toLowerCase() ?? ''
  const m: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
  }
  return m[ext] ?? 'image/jpeg'
}

/**
 * 从 xhtml 抽取章节：标题、段落、以及正文插图（转为 data URL）。
 * resolveImage：把 <img src>（相对章节文件的路径）解析为 data URL。
 */
function htmlToBlocks(
  html: string,
  index: number,
  resolveImage: (src: string) => string | undefined,
): { title: string; blocks: Block[] } {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script, style').forEach((n) => n.remove())

  const headingEls = doc.querySelectorAll('h1, h2, h3, h4')
  const titleEl = headingEls[0] as HTMLElement | undefined
  let title = titleEl?.textContent?.trim() ?? ''
  if (!title) title = `第 ${index + 1} 章`

  const blocks: Block[] = [{ id: `epub-h-${index}`, type: 'heading', level: 2, text: title }]
  let n = 0

  const walk = (root: Element) => {
    for (const child of Array.from(root.children)) {
      const tag = child.tagName.toLowerCase()
      if (tag === 'img') {
        const src = child.getAttribute('src') ?? ''
        const alt = child.getAttribute('alt')?.trim() ?? ''
        if (!src) continue
        const image = resolveImage(src)
        if (!image) continue
        blocks.push({ id: `epub-b-${index}-${n++}`, type: 'figure', caption: alt, image })
      } else if (/^h[1-6]$/.test(tag)) {
        const t = child.textContent?.trim() ?? ''
        if (!t || child === titleEl) continue
        const level = tag === 'h1' || tag === 'h2' ? 2 : 3
        blocks.push({ id: `epub-b-${index}-${n++}`, type: 'heading', level, text: t })
      } else if (tag === 'p' || tag === 'li') {
        const t = child.textContent?.trim() ?? ''
        if (t) blocks.push({ id: `epub-b-${index}-${n++}`, type: 'paragraph', text: t })
      } else {
        walk(child) // div / section / blockquote / ul / figure 等容器
      }
    }
  }
  walk(doc.body)

  if (blocks.length === 1) {
    const body = doc.body?.textContent?.trim() ?? ''
    for (const chunk of body.split(/\n+/)) {
      const t = chunk.trim()
      if (t) blocks.push({ id: `epub-b-${index}-${n++}`, type: 'paragraph', text: t })
    }
  }

  return { title, blocks }
}

export const epubImporter: BookImporter = {
  format: 'epub',
  name: 'EPUB 导入器',
  async import(file: File): Promise<ImportedBook> {
    const buf = new Uint8Array(await file.arrayBuffer())
    const files = unzipSync(buf)

    const containerXml = files['META-INF/container.xml']
    if (!containerXml) throw new Error('不是有效的 EPUB（缺少 container.xml）')

    const container = new DOMParser().parseFromString(
      new TextDecoder().decode(containerXml),
      'application/xml',
    )
    const rootfile = container.getElementsByTagNameNS('*', 'rootfile')[0]
    const opfPath = rootfile?.getAttribute('full-path') ?? ''

    const opfBytes = files[opfPath]
    if (!opfBytes) throw new Error('找不到 OPF 元数据文件')

    const opf = new DOMParser().parseFromString(new TextDecoder().decode(opfBytes), 'application/xml')
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''

    // 元数据
    const title = dcText(opf, 'title')
    const author = dcText(opf, 'creator')
    const description = dcText(opf, 'description')
    const publisher = dcText(opf, 'publisher')
    const language = dcText(opf, 'language')
    const date = dcText(opf, 'date')
    const publishedYear = parseInt(date, 10) || undefined

    // manifest：全部条目（id → href + media-type）
    const allItems = new Map<string, { href: string; media: string }>()
    const itemEls = Array.from(opf.getElementsByTagNameNS('*', 'item'))
    for (const el of itemEls) {
      const id = el.getAttribute('id')
      const href = el.getAttribute('href')
      const media = el.getAttribute('media-type') ?? ''
      if (id && href) allItems.set(id, { href, media })
    }

    // 封面：EPUB2 meta[cover] → EPUB3 properties="cover-image" → 常见 id
    let coverId: string | null = null
    for (const m of Array.from(opf.getElementsByTagNameNS('*', 'meta'))) {
      if ((m.getAttribute('name') ?? '').toLowerCase() === 'cover' && m.getAttribute('content')) {
        coverId = m.getAttribute('content')
        break
      }
    }
    if (!coverId) {
      for (const el of itemEls) {
        if ((el.getAttribute('properties') ?? '').includes('cover-image')) {
          coverId = el.getAttribute('id')
          break
        }
      }
    }
    if (!coverId && allItems.has('cover-image')) coverId = 'cover-image'
    if (!coverId && allItems.has('cover')) coverId = 'cover'

    let coverImage: string | undefined
    if (coverId && allItems.has(coverId)) {
      const item = allItems.get(coverId)!
      const path = resolvePath(baseDir, item.href)
      const bytes = files[path]
      if (bytes && bytes.length > 0 && /^image\//i.test(item.media)) {
        coverImage = bytesToDataUrl(bytes, item.media)
      }
    }

    // 章节 manifest（html / xhtml / xml）
    const manifest = new Map<string, string>()
    for (const [id, item] of allItems) {
      if (/html|xhtml|xml/i.test(item.media)) manifest.set(id, item.href)
    }

    // spine 顺序 → 抽取章节
    const spine = opf.getElementsByTagNameNS('*', 'spine')[0]
    const idrefs = spine
      ? Array.from(spine.getElementsByTagNameNS('*', 'itemref'))
          .map((el) => el.getAttribute('idref'))
          .filter((x): x is string => !!x)
      : []

    const blocks: Block[] = []
    const outline: OutlineItem[] = []

    idrefs.forEach((idref, i) => {
      const href = manifest.get(idref)
      if (!href) return
      const path = resolvePath(baseDir, href)
      const bytes = files[path]
      if (!bytes) return
      // 插图相对章节文件解析
      const chapterDir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
      const resolveImage = (src: string): string | undefined => {
        const imgPath = resolvePath(chapterDir, src)
        const imgBytes = files[imgPath]
        return imgBytes && imgBytes.length > 0
          ? bytesToDataUrl(imgBytes, guessImageMime(src))
          : undefined
      }
      const { title: chapterTitle, blocks: chapterBlocks } = htmlToBlocks(
        new TextDecoder().decode(bytes),
        i,
        resolveImage,
      )
      blocks.push(...chapterBlocks)
      outline.push({ id: `epub-o-${i}`, level: 1, title: chapterTitle, blockId: `epub-h-${i}` })
    })

    if (blocks.length === 0) {
      blocks.push({ id: 'epub-empty', type: 'paragraph', text: '（未能抽取正文，仍可作为元数据入库。）' })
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

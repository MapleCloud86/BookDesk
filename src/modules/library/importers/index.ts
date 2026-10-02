import type { Book } from '../types'
import { deriveCover } from '../books'
import { registerImporter, getImporter } from './registry'
import { epubImporter } from './epub'
import { preparePdfReading } from './pdfReading'
import { pdfImporter } from './pdf'

export { registerImporter, getImporter, getImporterFormats } from './registry'

let booted = false
export function bootImporters(): void {
  if (booted) return
  booted = true
  registerImporter(epubImporter)
  registerImporter(pdfImporter)
}

/** 由文件构造一本书（导入入口） */
export interface ImportPreparation {
  onProgress?: (page: number, total: number) => void
  onWarning?: (message: string) => void
}
export async function createBookFromFile(file: File, preparation: ImportPreparation = {}): Promise<Book> {
  const lower = file.name.toLowerCase()
  const format = lower.endsWith('.epub') ? 'epub' : lower.endsWith('.pdf') ? 'pdf' : null
  if (!format) throw new Error(`不支持的格式：${file.name}`)

  const importer = getImporter(format)
  if (!importer) throw new Error(`没有为「${format}」注册导入器`)

  const imported = await importer.import(file)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  const fileData = `data:${format === 'pdf' ? 'application/pdf' : 'application/epub+zip'};base64,${btoa(parts.join(''))}`
  const cover: { color: string; glyph: string; image?: string } =
    imported.cover ?? deriveCover(imported.title)

  const book: Book = {
    id: `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: imported.title || file.name,
    author: imported.author ?? '佚名',
    format,
    category: 'uncategorized',
    tags: [],
    cover: { color: cover.color, glyph: cover.glyph, image: cover.image },
    publisher: imported.publisher,
    publishedYear: imported.publishedYear,
    language: imported.language,
    description: imported.description,
    fileSize: imported.file.size,
    addedAt: Date.now(),
    progress: 0,
    blocks: imported.blocks,
    outline: imported.outline,
    file: imported.file,
    fileData,
    fileUrl: format === 'pdf' ? URL.createObjectURL(file) : undefined,
  }
  if (format === 'pdf') {
    try {
      const result = await preparePdfReading(book, preparation.onProgress)
      book.blocks = result.blocks
      book.outline = result.outline
      book.pdfReading = result.metadata
      if (!book.cover.image && result.coverImage) book.cover = { ...book.cover, image: result.coverImage }
      if (!result.blocks.length) preparation.onWarning?.('未提取到可靠正文，已保留 PDF 原版。')
      else if (!book.cover.image) preparation.onWarning?.('正文已准备好，首页封面生成失败，可在下次阅读时重试。')
    } catch {
      // 转换是衍生准备，失败不能让已选择的原文件丢失。
      preparation.onWarning?.('阅读版转换失败，已保留原文件，可在阅读时重试或使用原版。')
    }
  }
  return book
}

/** 已入库 EPUB 只恢复排版语义，保持原文本、段落 ID、目录与批注锚点。 */
let presentationCache: { id: string; source: string; blocks: Book['blocks']; task: Promise<NonNullable<Book['blocks']>> } | undefined
export function readingBlocks(book: Book): Promise<NonNullable<Book['blocks']>> {
  const original = book.blocks ?? []
  if (book.format !== 'epub' || !book.fileData || original.some((block) => block.presentation)) return Promise.resolve(original)
  if (presentationCache?.id === book.id && presentationCache.source === book.fileData && presentationCache.blocks === book.blocks) return presentationCache.task
  const fileData = book.fileData
  const task = (async () => {
    const bytes = Uint8Array.from(atob(fileData.split(',')[1] || ''), (char) => char.charCodeAt(0))
    const imported = await epubImporter.import(new File([bytes], book.file?.name || `${book.title}.epub`, { type: 'application/epub+zip' }))
    const byId = new Map((imported.blocks || []).map((block) => [block.id, block]))
    return original.map((block) => {
      const parsed = byId.get(block.id)
      return parsed && 'text' in parsed && 'text' in block && parsed.text === block.text && parsed.presentation
        ? { ...block, presentation: parsed.presentation } : block
    })
  })()
  // 只保留最近的一本，避免长时间使用时把多本书的正文留在内存。
  presentationCache = { id: book.id, source: fileData, blocks: book.blocks, task }
  void task.catch(() => { if (presentationCache?.task === task) presentationCache = undefined })
  return task
}

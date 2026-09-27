import type { Book } from '../types'
import { deriveCover } from '../books'
import { registerImporter, getImporter } from './registry'
import { epubImporter } from './epub'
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
export async function createBookFromFile(file: File): Promise<Book> {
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

  return {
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
}

import type { Book, PdfReadingResult } from '../types'
import { pdfFigures } from './pdfFigures'
import { pdfHasVectorGraphics } from './pdfGraphics'
import { pdfPageLines, pdfPagesToBlocks, type PdfPageText } from './pdfLayout'

/* 衍生正文随书库快照持久化；版本 + 原文件摘要防止误用旧转换结果。 */
const VERSION = 4
export async function preparePdfReading(book: Book, onProgress: (page: number, total: number) => void = () => {}, signal?: AbortSignal): Promise<PdfReadingResult> {
  if (!book.fileData) throw new Error('缺少原始 PDF 文件，请重新导入。')
  const bytes = Uint8Array.from(atob(book.fileData.split(',')[1] || ''), (char) => char.charCodeAt(0))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const sourceHash = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
  const cache = book.pdfReading?.sourceHash === sourceHash && Array.isArray(book.blocks) ? book.pdfReading : undefined
  if (cache?.version === VERSION) return { blocks: book.blocks!, outline: book.outline ?? [], metadata: cache, coverImage: book.cover.image }
  const reuse = cache?.version === 2 || cache?.version === 3
  // 仅复核程序生成的提示，不重排旧正文，保留已有插图、目录及批注锚点。
  const notices = reuse ? book.blocks!.filter(block => block.type === 'paragraph' && block.sourcePage
    && block.id === `pdf-p${block.sourcePage}-visual` && block.presentation?.role === 'caption'
    && block.text === `第 ${block.sourcePage} 原页含图像或图形，请查看原页以保留完整信息。`) : []
  if (reuse && book.cover.image && !notices.length) return { blocks: book.blocks!, outline: book.outline ?? [], metadata: { ...cache, version: VERSION }, coverImage: book.cover.image }
  if (signal?.aborted) throw new DOMException('取消转换', 'AbortError')
  const pdfjs = await import('pdfjs-dist')
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  // 首次发布的服务曾给 .mjs 返回二进制 MIME，响应会被浏览器缓存一小时。
  // worker 文件本身没变，内容哈希也没变；必须换请求键才能避开这份旧响应。
  pdfjs.GlobalWorkerOptions.workerSrc = `${workerUrl}${workerUrl.includes('?') ? '&' : '?'}reader-worker=2`
  const task = pdfjs.getDocument({ data: bytes, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/' })
  const abort = () => { void task.destroy() }
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  try {
    const pdf = await task.promise
    const pages: PdfPageText[] = []
    let coverImage: string | undefined
    const images = new Set(Object.entries(pdfjs.OPS).filter(([name]) => /^paint.*Image/.test(name)).map(([, op]) => op))
    if (reuse) {
      const pageNumbers = [...new Set([...notices.map(block => block.sourcePage!), ...(!book.cover.image ? [1] : [])])].sort((a, b) => a - b)
      const remove = new Set<string>()
      for (const [index, number] of pageNumbers.entries()) {
        const page = await pdf.getPage(number)
        const operators = await page.getOperatorList()
        if (notices.some(block => block.sourcePage === number)) {
          const hasImages = operators.fnArray.some(op => images.has(op))
          const extractedImage = book.blocks!.some(block => block.type === 'figure' && block.sourcePage === number)
          if (!pdfHasVectorGraphics(operators, pdfjs.OPS, page.getViewport({ scale: 1 })) && !(hasImages && !extractedImage)) remove.add(`pdf-p${number}-visual`)
        }
        if (number === 1 && !book.cover.image) {
          try { coverImage = (await pdfFigures(page, operators, images, pdfjs.AnnotationMode.DISABLE, signal, true)).coverImage }
          catch (reason) { if (signal?.aborted) throw reason }
        }
        page.cleanup()
        onProgress(index + 1, pageNumbers.length)
      }
      return { blocks: remove.size ? book.blocks!.filter(block => !remove.has(block.id)) : book.blocks!, outline: book.outline ?? [], metadata: { ...cache, version: book.cover.image || coverImage ? VERSION : 2 }, coverImage: book.cover.image ?? coverImage }
    }
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const viewport = page.getViewport({ scale: 1 })
      const content = await page.getTextContent()
      const items = content.items.filter((item): item is import('pdfjs-dist/types/src/display/api').TextItem => 'str' in item)
      const operators = await page.getOperatorList()
      const hasImages = operators.fnArray.some((op) => images.has(op))
      const vectorGraphics = pdfHasVectorGraphics(operators, pdfjs.OPS, viewport)
      const visual = hasImages || vectorGraphics
      const parsed = pdfPageLines(number, viewport.width, viewport.height, items, visual)
      if (hasImages || number === 1) {
        try {
          const artwork = await pdfFigures(page, operators, images, pdfjs.AnnotationMode.DISABLE, signal, number === 1)
          parsed.figures = artwork.figures
          coverImage ??= artwork.coverImage
        }
        catch (reason) {
          if (signal?.aborted) throw reason
          // 个别图片无法绘制时仍显示正文，保留明确的原页提示。
          parsed.figures = []
        }
      }
      parsed.visual = vectorGraphics || (hasImages && !parsed.figures?.length)
      pages.push({ ...parsed, complex: parsed.complex || page.rotate % 360 !== 0 })
      page.cleanup()
      onProgress(number, pdf.numPages)
    }
    const { blocks, unsupportedPages } = pdfPagesToBlocks(pages)
    const outline = blocks.filter((block) => block.type === 'heading').map((block) => ({ id: `o-${block.id}`, title: block.text, level: block.level, blockId: block.id }))
    return { blocks, outline, coverImage, metadata: { version: coverImage ? VERSION : 2, sourceHash, pageCount: pdf.numPages, unsupportedPages } }
  } finally {
    signal?.removeEventListener('abort', abort)
    await task.destroy()
  }
}

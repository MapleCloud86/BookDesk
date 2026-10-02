import type { PDFPageProxy } from 'pdfjs-dist'
import type { PdfFigure } from './pdfLayout'

/* 截取实际绘制的图片区域，保留裁剪、透明蒙版和叠加内容，不直接导出未合成的原图。 */
type OperatorList = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>
interface Bounds {
  isEmpty(index: number): boolean
  minX(index: number): number
  minY(index: number): number
  maxX(index: number): number
  maxY(index: number): number
}
interface Rect { left: number; top: number; right: number; bottom: number }
function combine(a: Rect, b: Rect): Rect {
  return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }
}
function overlaps(a: Rect, b: Rect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

export async function pdfFigures(page: PDFPageProxy, operators: OperatorList, imageOps: Set<number>, annotationMode: number, signal?: AbortSignal, includeCover = false): Promise<{ figures: PdfFigure[]; coverImage?: string }> {
  const indices = operators.fnArray.flatMap((op, index) => imageOps.has(op) ? [index] : [])
  if (!indices.length && !includeCover) return { figures: [] }
  const original = page.getViewport({ scale: 1 })
  // 单页顺序处理，限制像素与边长；缓存压缩后的图片而非临时地址。
  const scale = Math.min(2, 1600 / Math.max(original.width, original.height), Math.sqrt(2500000 / (original.width * original.height)))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法生成 PDF 插图')
  const render = page.render({ canvas, canvasContext: ctx, viewport, recordOperations: true, annotationMode })
  const abort = () => render.cancel()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  try {
    await render.promise
    let coverImage: string | undefined
    if (includeCover) {
      const cover = document.createElement('canvas')
      const ratio = Math.min(1, 480 / Math.max(canvas.width, canvas.height))
      cover.width = Math.max(1, Math.round(canvas.width * ratio))
      cover.height = Math.max(1, Math.round(canvas.height * ratio))
      try {
        const context = cover.getContext('2d')
        if (!context) throw new Error('无法生成 PDF 封面')
        context.drawImage(canvas, 0, 0, cover.width, cover.height)
        coverImage = cover.toDataURL('image/webp', .9)
      } finally { cover.width = cover.height = 0 }
    }
    if (!indices.length) return { figures: [], coverImage }
    const bounds = page.recordedBBoxes as Bounds | null
    if (!bounds) throw new Error('无法定位 PDF 插图')
    const rectangles: Rect[] = []
    for (const index of indices) {
      if (bounds.isEmpty(index)) continue
      // PDF.js 将操作边界量化到 256 格，向外取整避免切掉图像边缘。
      let rect: Rect = {
        left: Math.max(0, Math.floor(bounds.minX(index) * canvas.width) - 1),
        top: Math.max(0, Math.floor(bounds.minY(index) * canvas.height) - 1),
        right: Math.min(canvas.width, Math.ceil(bounds.maxX(index) * canvas.width) + 1),
        bottom: Math.min(canvas.height, Math.ceil(bounds.maxY(index) * canvas.height) + 1),
      }
      if (rect.right <= rect.left || rect.bottom <= rect.top) continue
      // 拼接 / 重叠图像属于同一插图，合并后保留透明蒙版与切片的最终效果。
      for (let i = rectangles.length - 1; i >= 0; i--) {
        if (overlaps(rect, rectangles[i])) { rect = combine(rect, rectangles[i]); rectangles.splice(i, 1); i = rectangles.length }
      }
      rectangles.push(rect)
    }
    const figures = rectangles.sort((a, b) => a.top - b.top || a.left - b.left).map((rect) => {
      const crop = document.createElement('canvas')
      crop.width = rect.right - rect.left
      crop.height = rect.bottom - rect.top
      try {
        const cropContext = crop.getContext('2d')
        if (!cropContext) throw new Error('无法生成 PDF 插图')
        cropContext.drawImage(canvas, rect.left, rect.top, crop.width, crop.height, 0, 0, crop.width, crop.height)
        return { image: crop.toDataURL('image/webp', .9), top: Math.max(viewport.convertToPdfPoint(rect.left, rect.top)[1], viewport.convertToPdfPoint(rect.right, rect.bottom)[1]) }
      } finally { crop.width = crop.height = 0 }
    })
    return { figures, coverImage }
  } finally {
    signal?.removeEventListener('abort', abort)
    canvas.width = canvas.height = 0
  }
}

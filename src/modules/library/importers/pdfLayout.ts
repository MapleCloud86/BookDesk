import type { Block } from '@/platform/contracts'

/* PDF 坐标只用于恢复内容层次；复杂页保留原版入口，不猜测列或表格顺序。 */
export interface PdfTextItem {
  str: string
  transform: number[]
  width: number
  height: number
  dir?: string
}
export interface PdfLine { text: string; x: number; y: number; width: number; size: number; margin: boolean }
export interface PdfFigure { image: string; top: number }
export interface PdfPageText { page: number; width: number; height: number; lines: PdfLine[]; complex: boolean; visual: boolean; figures?: PdfFigure[] }
const cjk = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/
function joinText(a: string, b: string): string {
  if (/[a-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b
  return a + (cjk.test(a.slice(-1)) && (cjk.test(b[0]) || /^[，。！？；：、）]/.test(b)) ? '' : ' ') + b
}
export function pdfPageLines(page: number, width: number, height: number, items: PdfTextItem[], visual = false): PdfPageText {
  const sorted = items.filter((item) => item.str.trim()).sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
  const rows: PdfTextItem[][] = []
  let complex = sorted.some((item) => item.dir === 'ttb' || Math.abs(item.transform[1]) > .1 || Math.abs(item.transform[2]) > .1)
  for (const item of sorted) {
    const row = rows[rows.length - 1]
    if (row && Math.abs(row[0].transform[5] - item.transform[5]) < Math.max(2, item.height * .3)) row.push(item)
    else rows.push([item])
  }
  let splitRows = 0
  const lines = rows.map((row): PdfLine => {
    row.sort((a, b) => a.transform[4] - b.transform[4])
    let text = '', end = row[0].transform[4]
    let largeGaps = 0
    for (const item of row) {
      const gap = item.transform[4] - end
      if (gap > width * .12) largeGaps += 1
      const part = item.str.trim()
      text = text ? (gap > item.height * .15 ? joinText(text, part) : text + part) : part
      end = Math.max(end, item.transform[4] + item.width)
    }
    if (largeGaps > 0) splitRows += 1
    const first = row[0]
    return { text, x: first.transform[4], y: first.transform[5], width: end - first.transform[4], size: Math.max(...row.map((item) => item.height || Math.abs(item.transform[3]))), margin: first.transform[5] > height * .92 || first.transform[5] < height * .08 }
  })
  // 多栏、表格的同一行存在反复大空隙；竖排与乱码也不强制重排。
  const leftRows = lines.filter((line) => line.x + line.width < width * .48).length
  const rightRows = lines.filter((line) => line.x > width * .52).length
  complex ||= (leftRows >= 3 && rightRows >= 3) || splitRows >= 3 || (lines.some((line) => /[\ufffd\u0000-\u0008\ue000-\uf8ff]/.test(line.text)))
  return { page, width, height, lines, complex, visual }
}
function marginKey(line: PdfLine, height: number): string { return `${line.y > height / 2 ? 'top' : 'bottom'}:${line.text}` }
export function pdfPagesToBlocks(pages: PdfPageText[]): { blocks: Block[]; unsupportedPages: number[]; readablePages: number } {
  const repeated = new Map<string, Set<number>>()
  for (const page of pages) for (const line of page.lines.filter((line) => line.margin)) {
    const key = marginKey(line, page.height)
    if (!repeated.has(key)) repeated.set(key, new Set())
    repeated.get(key)!.add(page.page)
  }
  const blocks: Block[] = []
  const unsupportedPages: number[] = []
  let readablePages = 0
  for (const page of pages) {
    const lines = page.lines.filter((line) => !line.margin || (!/^[-—\s]*\d+[-—\s]*$/.test(line.text) && (repeated.get(marginKey(line, page.height))?.size ?? 0) < Math.max(3, Math.ceil(pages.length * .6))))
    const figures = [...(page.figures ?? [])].sort((a, b) => b.top - a.top)
    let figureIndex = 0
    const addFigure = () => {
      const figure = figures[figureIndex]
      blocks.push({ id: `pdf-p${page.page}-fig${figureIndex++}`, type: 'figure', image: figure.image, caption: `第 ${page.page} 原页插图`, sourcePage: page.page })
    }
    const before = (y: number) => { while (figureIndex < figures.length && figures[figureIndex].top >= y) addFigure() }
    const id = (index: number) => `pdf-p${page.page}-b${index}`
    if (page.complex || lines.length === 0) {
      unsupportedPages.push(page.page)
      if (page.complex || !figures.length) blocks.push({ id: id(0), type: 'paragraph', text: `第 ${page.page} 原页${page.complex ? '排版复杂，建议查看原版。' : '没有可提取文字，请查看原版。'}`, sourcePage: page.page, presentation: { role: 'caption' } })
      while (figureIndex < figures.length) addFigure()
      continue
    }
    readablePages += 1
    const sizes = lines.map((line) => line.size).sort((a, b) => a - b)
    const bodySize = sizes[Math.floor((sizes.length - 1) / 2)] || 12
    const maxWidth = Math.max(...lines.map((line) => line.width))
    let paragraph = ''
    let start = 0
    const flush = () => {
      if (paragraph) {
        // 插图落在相邻段落边界，不拆原文，旧批注的段落 ID 与文本仍能匹配。
        before(lines[start].y)
        blocks.push({ id: id(start), type: 'paragraph', text: paragraph, sourcePage: page.page })
      }
      paragraph = ''
    }
    lines.forEach((line, index) => {
      if (line.size >= bodySize * 1.25 && line.text.length < 140) {
        flush()
        before(line.y)
        blocks.push({ id: id(index), type: 'heading', level: line.size >= bodySize * 1.6 ? 1 : 2, text: line.text, sourcePage: page.page })
      } else {
        const previous = lines[index - 1]
        if (paragraph && previous && (previous.y - line.y > bodySize * 1.85 || line.x - previous.x > bodySize || previous.width < maxWidth * .8 || /[。！？.!?]$/.test(previous.text))) flush()
        if (!paragraph) start = index
        paragraph = paragraph ? joinText(paragraph, line.text) : line.text
      }
    })
    flush()
    while (figureIndex < figures.length) addFigure()
    if (page.visual) blocks.push({ id: `pdf-p${page.page}-visual`, type: 'paragraph', text: `第 ${page.page} 原页含图像或图形，请查看原页以保留完整信息。`, sourcePage: page.page, presentation: { role: 'caption' } })
  }
  return { blocks: readablePages ? blocks : [], unsupportedPages, readablePages }
}

import type { PDFPageProxy } from 'pdfjs-dist'

type Operators = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>
type Box = [number, number, number, number]
type State = { matrix: number[]; clip: Box }
const multiply = (a: number[], b: number[]) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
]
function bounds(box: ArrayLike<number>, matrix: number[]): Box {
  const points = [[box[0], box[1]], [box[0], box[3]], [box[2], box[1]], [box[2], box[3]]]
    .map(([x, y]) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]])
  return [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))]
}
const intersect = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
function rectangle(path: ArrayLike<number> | undefined): boolean {
  // PDF.js 的矩形路径为 moveTo、三个 lineTo、closePath；不把满页复杂插画当背景。
  return !!path && path.length === 13 && path[0] === 0 && path[3] === 1 && path[6] === 1 && path[9] === 1 && path[12] === 4
    && ((path[1] === path[4] && path[5] === path[8] && path[7] === path[10] && path[11] === path[2])
      || (path[2] === path[5] && path[4] === path[7] && path[8] === path[11] && path[10] === path[1]))
}

/* 路径数量不是图形数量：裁剪、整页背景和文字下划线都使用路径。按实际页面尺寸判断。 */
export function pdfHasVectorGraphics(operators: Operators, ops: Record<string, number>, viewport: { width: number; height: number; transform: number[]; scale: number }): boolean {
  const paints = new Set([ops.stroke, ops.closeStroke, ops.fill, ops.eoFill, ops.fillStroke, ops.eoFillStroke, ops.closeFillStroke, ops.closeEOFillStroke])
  let state: State = { matrix: viewport.transform, clip: [0, 0, viewport.width, viewport.height] }
  const stack: State[] = []
  let clipping = false
  for (let i = 0; i < operators.fnArray.length; i++) {
    const op = operators.fnArray[i], args = operators.argsArray[i]
    if (op === ops.save || op === ops.paintFormXObjectBegin || op === ops.beginGroup) {
      stack.push({ matrix: [...state.matrix], clip: [...state.clip] })
      if (op === ops.paintFormXObjectBegin) {
        if (args[0]) state.matrix = multiply(state.matrix, args[0])
        if (args[1]) state.clip = intersect(state.clip, bounds(args[1], state.matrix))
      }
    } else if (op === ops.restore || op === ops.paintFormXObjectEnd || op === ops.endGroup) {
      state = stack.pop() ?? state
    } else if (op === ops.transform) state.matrix = multiply(state.matrix, args)
    else if (op === ops.clip || op === ops.eoClip) clipping = true
    else if (op === ops.constructPath) {
      const box = args[2] ? bounds(args[2], state.matrix) : undefined
      if (box && paints.has(args[0])) {
        const visible = intersect(state.clip, box)
        const width = visible[2] - visible[0], height = visible[3] - visible[1]
        // 电子书常把正文区先裁剪；背景填满的是该区域，不一定覆盖整张纸。
        const background = (args[0] === ops.fill || args[0] === ops.eoFill) && rectangle(args[1]?.[0])
          && (state.clip[2] - state.clip[0]) * (state.clip[3] - state.clip[1]) >= viewport.width * viewport.height * .5
          && width >= (state.clip[2] - state.clip[0]) * .9 && height >= (state.clip[3] - state.clip[1]) * .9
        // 细线和小装饰不是需要原页补充的插图；阈值使用页面点数，而非 PDF 内部坐标。
        if (!background && Math.min(width, height) > 3 * viewport.scale && Math.max(width, height) > 12 * viewport.scale) return true
      }
      if (clipping && box) state.clip = intersect(state.clip, box)
      clipping = false
    }
  }
  return false
}

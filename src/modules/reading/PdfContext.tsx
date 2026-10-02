import { createContext, useContext } from 'react'

/* 仅阅读模块消费的原页入口，不进入全局偏好或跨模块状态。 */
export const PdfContext = createContext<{ showOriginal: (page?: number) => void } | null>(null)
export const usePdfOriginal = () => useContext(PdfContext)

export function visiblePdfPage(): number {
  const viewport = document.querySelector<HTMLElement>('[data-reader-viewport]')
  if (!viewport) return 1
  const bounds = viewport.getBoundingClientRect()
  for (const block of viewport.querySelectorAll<HTMLElement>('[data-source-page]')) {
    if (Array.from(block.getClientRects()).some((rect) => rect.right > bounds.left && rect.left < bounds.right && rect.bottom > bounds.top && rect.top < bounds.bottom)) return Number(block.dataset.sourcePage) || 1
  }
  return 1
}

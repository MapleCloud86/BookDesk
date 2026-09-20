/* 阅读定位共用同一入口，避免目录 / 批注绕过横向分页而把页面停在半页。 */
export function pageStride(viewport: HTMLElement): number {
  const article = viewport.querySelector('article')
  const gap = article ? Number.parseFloat(getComputedStyle(article).columnGap) || 0 : 0
  return viewport.clientWidth + gap
}

export function scrollReaderToElement(element: HTMLElement) {
  const viewport = element.closest<HTMLElement>('[data-reader-viewport]')
  if (!viewport || viewport.dataset.mode !== 'paged') {
    element.scrollIntoView({ block: 'start', behavior: 'instant' })
    viewport?.dispatchEvent(new Event('reader-location'))
    return
  }
  const rect = element.getClientRects()[0]
  if (!rect) return
  const left = rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft
  viewport.scrollTo({ left: Math.floor((left + 1) / pageStride(viewport)) * pageStride(viewport), top: 0, behavior: 'instant' })
  // scroll 事件是异步的；先更新定位快照，避免字体 / 图片重排把新跳转拉回旧位置。
  viewport.dispatchEvent(new Event('reader-location'))
}

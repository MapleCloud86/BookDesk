import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ReadingMode } from '@/platform/prefs'
import { pageStride, scrollReaderToElement } from './navigation'
import { isDesktop } from '@/platform/desktop'
import { loadKey, saveKey, registerStorageFlusher } from '@/platform/storage/kv'

type Position = { id: string; fraction: number }

/** 记录当前段落和段内位置；窗口、字号或阅读模式变化时不退回书首。 */
function capture(viewport: HTMLElement, paged: boolean): Position | null {
  const bounds = viewport.getBoundingClientRect()
  for (const el of viewport.querySelectorAll<HTMLElement>('[data-block-id]')) {
    const rects = Array.from(el.getClientRects())
    const index = rects.findIndex((r) => r.right > bounds.left && r.left < bounds.right && r.bottom > bounds.top && r.top < bounds.bottom)
    if (index < 0) continue
    const rect = rects[index]
    return { id: el.dataset.blockId!, fraction: paged ? index / rects.length : Math.max(0, (bounds.top - rect.top) / Math.max(1, rect.height)) }
  }
  return null
}

export function usePagination({ viewportRef, mode, documentId, progress, fontScale, width, typography, onProgress }: {
  viewportRef: RefObject<HTMLDivElement>
  mode: ReadingMode
  documentId: string
  progress: number
  fontScale: number
  width: number
  typography: string
  onProgress: (value: number) => void
}) {
  const [pagination, setPagination] = useState({ page: 0, pages: 1 })
  const position = useRef<Position | null>(null)
  const restoredOffset = useRef<{ left: number; top: number } | null>(null)
  const savedProgress = useRef(progress)
  const reportedProgress = useRef<number | null>(null)
  const progressCallback = useRef(onProgress)
  progressCallback.current = onProgress
  const currentDocument = useRef(documentId)
  const loadedPosition = useRef(!isDesktop())
  const farthestProgress = useRef(progress)
  const savePositionTimer = useRef(0)
  const savePositionRef = useRef<() => Promise<void>>(async () => {})
  const paged = mode === 'paged'
  /**
   * 重排恢复的入口。平时由下面的 ResizeObserver 触发，但**横向翻页是 CSS 多列**：
   * 正文插内容只长 scrollWidth，article 的 border box 不变 → ResizeObserver 不响。
   * 所以双语译文入场后要由调用方显式叫一次（见 useTranslation 的 onCommit）。
   */
  const realignRef = useRef<() => void>(() => {})

  const onScroll = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || !loadedPosition.current) return
    const stride = pageStride(viewport)
    const pages = paged ? Math.max(1, Math.round((viewport.scrollWidth - viewport.clientWidth) / stride) + 1) : 1
    const page = Math.min(pages - 1, Math.max(0, Math.round(viewport.scrollLeft / stride)))
    const max = viewport.scrollHeight - viewport.clientHeight
    const p = paged ? (pages > 1 ? page / (pages - 1) : 0) : (max > 0 ? viewport.scrollTop / max : 0)
    savedProgress.current = Math.max(0, Math.min(1, p))
    farthestProgress.current = Math.max(farthestProgress.current, savedProgress.current)
    const restored = restoredOffset.current
    // 重排只是把旧段落所在页对齐；该页可能多出上一段的尾行，不能把它当成新阅读位置。
    if (!position.current || !restored || Math.abs(restored.left - viewport.scrollLeft) > 1 || Math.abs(restored.top - viewport.scrollTop) > 1) {
      restoredOffset.current = null
      position.current = capture(viewport, paged)
    }
    setPagination((old) => old.page === page && old.pages === pages ? old : { page, pages })
    if (reportedProgress.current !== savedProgress.current) {
      reportedProgress.current = savedProgress.current
      progressCallback.current(savedProgress.current)
    }
    if (isDesktop()) {
      window.clearTimeout(savePositionTimer.current)
      savePositionTimer.current = window.setTimeout(() => { void savePositionRef.current().catch(() => {}) }, 200)
    }
  }, [paged, viewportRef])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const article = viewport?.querySelector('article')
    if (!viewport || !article) return
    if (currentDocument.current !== documentId) {
      currentDocument.current = documentId
      savedProgress.current = progress
      reportedProgress.current = null
      position.current = null
      restoredOffset.current = null
      loadedPosition.current = !isDesktop()
      farthestProgress.current = progress
    }
    let active = true
    const restore = () => {
      if (!active || !loadedPosition.current) return
      const anchor = position.current
      const element = anchor ? Array.from(viewport.querySelectorAll<HTMLElement>('[data-block-id]')).find((el) => el.dataset.blockId === anchor.id) : null
      if (element && anchor) {
        if (paged) {
          const rects = Array.from(element.getClientRects())
          const rect = rects[Math.min(rects.length - 1, Math.floor(anchor.fraction * rects.length))]
          if (rect) {
            const left = rect.left - viewport.getBoundingClientRect().left + viewport.scrollLeft
            viewport.scrollTo({ left: Math.floor((left + 1) / pageStride(viewport)) * pageStride(viewport), top: 0, behavior: 'instant' })
          }
        } else {
          scrollReaderToElement(element)
          viewport.scrollTop += element.getBoundingClientRect().height * anchor.fraction
          viewport.scrollLeft = 0
        }
      } else if (paged) {
        const stride = pageStride(viewport)
        const last = Math.max(0, Math.round((viewport.scrollWidth - viewport.clientWidth) / stride))
        viewport.scrollTo({ left: Math.round(savedProgress.current * last) * stride, top: 0, behavior: 'instant' })
      } else {
        viewport.scrollTo({ top: savedProgress.current * (viewport.scrollHeight - viewport.clientHeight), left: 0, behavior: 'instant' })
      }
      restoredOffset.current = { left: viewport.scrollLeft, top: viewport.scrollTop }
      viewport.style.setProperty('--page-height', `${article.clientHeight}px`)
      onScroll()
    }
    if (!loadedPosition.current) {
      void loadKey<Position & { progress: number; farthest?: number }>(`reading-position:${documentId}`).then((saved) => {
        if (!active) return
        if (saved && typeof saved.id === 'string' && Number.isFinite(saved.fraction) && Number.isFinite(saved.progress)) {
          position.current = { id: saved.id, fraction: Math.max(0, Math.min(1, saved.fraction)) }
          savedProgress.current = Math.max(0, Math.min(1, saved.progress))
          farthestProgress.current = Math.max(farthestProgress.current, saved.farthest ?? saved.progress)
        }
        loadedPosition.current = true
        restore()
      }).catch((error: Error) => {
        if (!active) return
        loadedPosition.current = true
        window.dispatchEvent(new CustomEvent('shuan-storage-error', { detail: error.message }))
        restore()
      })
    } else restore()
    realignRef.current = restore
    const observer = new ResizeObserver(restore)
    observer.observe(viewport)
    observer.observe(article)
    const locate = () => { restoredOffset.current = null; onScroll() }
    viewport.addEventListener('reader-location', locate)
    viewport.addEventListener('load', restore, true)
    void window.document.fonts.ready.then(restore)
    return () => {
      active = false
      realignRef.current = () => {}
      observer.disconnect()
      viewport.removeEventListener('reader-location', locate)
      viewport.removeEventListener('load', restore, true)
    }
    // progress 由本 hook 回写，只在换书时恢复，不能每次进度变化都重新定位。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, paged, fontScale, width, typography, viewportRef, onScroll])

  useEffect(() => {
    if (!isDesktop()) return
    const save = async () => {
      if (!loadedPosition.current || !position.current) return
      if (!await saveKey(`reading-position:${documentId}`, { ...position.current, progress: savedProgress.current, farthest: farthestProgress.current })) throw new Error('阅读位置尚未保存')
    }
    savePositionRef.current = save
    const unregister = registerStorageFlusher(save)
    return () => { unregister(); window.clearTimeout(savePositionTimer.current); void save().catch(() => {}); savePositionRef.current = async () => {} }
  }, [documentId])

  const goToPage = useCallback((index: number) => {
    const viewport = viewportRef.current
    if (!viewport || !paged) return
    restoredOffset.current = null
    const stride = pageStride(viewport)
    const last = Math.max(0, Math.round((viewport.scrollWidth - viewport.clientWidth) / stride))
    viewport.scrollTo({ left: Math.max(0, Math.min(last, index)) * stride, top: 0, behavior: 'instant' })
    onScroll()
  }, [paged, viewportRef, onScroll])

  useEffect(() => {
    if (!paged) return
    const viewport = viewportRef.current
    if (!viewport) return
    const turn = (direction: number) => goToPage(Math.round(viewport.scrollLeft / pageStride(viewport)) + direction)
    const onKey = (event: KeyboardEvent) => {
      // 原版覆盖层保留阅读器挂载，但此时快捷键不应翻动隐藏的正文。
      if (getComputedStyle(viewport).visibility === 'hidden') return
      const target = event.target as HTMLElement
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
      if (target.closest('button') && !target.closest('[aria-label="翻页"]')) return
      if (window.document.querySelector('[role="dialog"]')) return
      if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); turn(1) }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); turn(-1) }
      if (event.key === 'Home') { event.preventDefault(); goToPage(0) }
      if (event.key === 'End') { event.preventDefault(); goToPage(Infinity) }
    }
    let touch: { x: number; y: number } | null = null
    const onTouchStart = (event: TouchEvent) => {
      touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
    }
    const onTouchEnd = (event: TouchEvent) => {
      if (!touch || !event.changedTouches.length || !window.getSelection()?.isCollapsed) return
      const dx = event.changedTouches[0].clientX - touch.x
      const dy = event.changedTouches[0].clientY - touch.y
      touch = null
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    viewport.addEventListener('touchstart', onTouchStart, { passive: true })
    viewport.addEventListener('touchend', onTouchEnd, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      viewport.removeEventListener('touchstart', onTouchStart)
      viewport.removeEventListener('touchend', onTouchEnd)
    }
  }, [paged, viewportRef, goToPage])

  const realign = useCallback(() => realignRef.current(), [])

  return { ...pagination, onScroll, goToPage, realign }
}

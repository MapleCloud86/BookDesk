/* 阅读字体仅从本站按需加载，完整原字体保留许可证与字形。 */
import { useEffect, useState } from 'react'
import type { ReaderFont } from '@/platform/prefs'

export const READER_FONTS: { id: ReaderFont; label: string; family: string; file?: string }[] = [
  { id: 'hei', label: '黑体', family: 'ShuanReaderHei', file: '/fonts/SourceHanSansCN-Regular.otf' },
  { id: 'song', label: '宋体', family: 'ShuanReaderSong', file: '/fonts/SourceHanSerifCN-Regular.otf' },
  { id: 'wenkai', label: '霞鹜文楷屏幕阅读版', family: 'ShuanReaderWenkai', file: '/fonts/LXGWWenKaiScreen.ttf' },
  { id: 'system', label: '系统字体', family: 'system-ui' },
]
export function readerFontFamily(id: ReaderFont) {
  const font = READER_FONTS.find((font) => font.id === id)!
  return `"${font.family}", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`
}
const loading = new Map<ReaderFont, Promise<void>>()
function loadFont(id: ReaderFont) {
  if (loading.has(id)) return loading.get(id)!
  const font = READER_FONTS.find((font) => font.id === id)!
  const file = font.file
  if (!file) return Promise.resolve()
  const promise = (async () => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 120000)
    try {
      const response = await fetch(file, { signal: controller.signal, cache: 'force-cache' })
      if (!response.ok) throw new Error('字体下载失败')
      const face = new FontFace(font.family, await response.arrayBuffer())
      await face.load()
      document.fonts.add(face)
    } finally { clearTimeout(timeout) }
  })()
  loading.set(id, promise)
  void promise.catch(() => loading.delete(id))
  return promise
}

export function useReaderFont(id: ReaderFont, realign: () => void) {
  const [result, setResult] = useState<{ id: ReaderFont; status: 'loading' | 'ready' | 'error' }>({ id, status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setResult({ id, status: 'loading' })
    void loadFont(id).then(() => {
      if (active) { setResult({ id, status: 'ready' }); realign() }
    }, () => { if (active) setResult({ id, status: 'error' }) })
    return () => { active = false }
  }, [id, attempt, realign])
  return { status: result.id === id ? result.status : 'loading', retry: () => setAttempt((n) => n + 1) }
}

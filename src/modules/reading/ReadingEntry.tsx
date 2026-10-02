import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { preparePdfReading, useLibraryActions, useLibrarySelector, useLibraryStatus, type Book, type PdfReadingResult } from '@/modules/library'
import { navigate, registerNavigationGate, readerBackTarget } from '@/platform/router'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/platform/ui/dialog'
import { Button } from '@/platform/ui/button'
import s from './ReadingEntry.module.css'

/* 准备宿主留在路由外，所有用户阅读入口共享同一请求与取消语义。 */
type Prepared = { id: string; source: Book['fileData']; result: PdfReadingResult | null; original: boolean }
type Request = { book: Book; to: string; from: string; direct: boolean; controller: AbortController; result: PdfReadingResult | null }
type Preparation = { title: string; page: number; total: number; error: string; detail: string }
const PreparedContext = createContext<Prepared | null>(null)

export function usePreparedPdf(book: Book): Prepared | null {
  const entry = useContext(PreparedContext)
  return entry?.id === book.id && entry.source === book.fileData ? entry : null
}

function readId(hash: string): string | null {
  if (!hash.startsWith('#/read/')) return null
  try { return decodeURIComponent(hash.slice('#/read/'.length)) } catch { return null }
}

function failure(reason: unknown): { error: string; detail: string } {
  const name = reason instanceof Error ? reason.name : ''
  const detail = String(reason instanceof Error ? reason.message : reason || '未知错误').slice(0, 1000)
  const error = name === 'PasswordException' ? '此 PDF 需要密码，暂时请用原版阅读。'
    : name === 'InvalidPDFException' ? 'PDF 文件无法解析，请检查原版是否能打开，或重新导入完整文件。'
    : /worker|dynamically imported module|module script|MIME/i.test(detail) ? 'PDF 转换程序加载失败，请刷新页面后重试。'
    : '阅读版转换失败，可重试或使用原版阅读。'
  return { error, detail }
}

export function ReadingEntryProvider({ children }: { children: ReactNode }) {
  const { getState, dispatch } = useLibraryActions()
  const { ready } = useLibraryStatus()
  const books = useLibrarySelector((state) => state.books)
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const preparedRef = useRef<Prepared | null>(null)
  const request = useRef<Request | null>(null)
  const bypass = useRef<string | null>(null)
  const [preparation, setPreparation] = useState<Preparation | null>(null)

  function stop() {
    request.current?.controller.abort()
    request.current = null
    setPreparation(null)
  }
  function valid(value: Request): boolean {
    return request.current === value && !value.controller.signal.aborted && window.location.hash === value.from
      && getState().books.some((book) => book.id === value.book.id && book.fileData === value.book.fileData)
  }
  function enter(value: Request, original: boolean) {
    if (!valid(value)) { if (request.current === value) stop(); return }
    const entry = { id: value.book.id, source: value.book.fileData, result: value.result, original }
    preparedRef.current = entry
    setPrepared(entry)
    request.current = null
    setPreparation(null)
    dispatch({ type: 'open-book', id: value.book.id })
    if (!value.direct) {
      bypass.current = value.to
      navigate(value.to)
    }
  }
  function start(book: Book, to: string, direct: boolean) {
    stop()
    const value: Request = { book, to, from: window.location.hash, direct, controller: new AbortController(), result: null }
    request.current = value
    setPreparation({ title: book.title, page: 0, total: 0, error: '', detail: '' })
    void preparePdfReading(book, (page, total) => {
      if (valid(value)) setPreparation((state) => state && { ...state, page, total })
    }, value.controller.signal).then((result) => {
      if (!valid(value)) { if (request.current === value) stop(); return }
      value.result = result
      if (book.fileData) dispatch({ type: 'cache-pdf-reading', id: book.id, source: book.fileData, result })
      if (result.blocks.length) enter(value, false)
      else setPreparation((state) => state && { ...state, error: '此 PDF 暂不适合重排，请使用原版阅读。' })
    }, (reason: unknown) => {
      if (!valid(value)) { if (request.current === value) stop(); return }
      setPreparation((state) => state && { ...state, ...failure(reason) })
    })
  }
  function cancel() {
    const direct = request.current?.direct
    stop()
    if (direct) navigate(readerBackTarget().hash)
  }

  useEffect(() => {
    if (!ready) return
    const unregister = registerNavigationGate((to) => {
      if (bypass.current === to) { bypass.current = null; return false }
      const id = readId(to)
      const book = getState().books.find((item) => item.id === id)
      if (book?.format !== 'pdf') { stop(); return false }
      if (request.current?.to !== to) start(book, to, false)
      return true
    })
    const onHash = () => {
      if (request.current && window.location.hash !== request.current.from) stop()
      const book = getState().books.find((item) => item.id === readId(window.location.hash))
      if (book?.format !== 'pdf') return
      const entry = preparedRef.current
      if (entry?.id === book.id && entry.source === book.fileData) return
      if (!request.current) start(book, window.location.hash, true)
    }
    window.addEventListener('hashchange', onHash)
    onHash()
    return () => {
      unregister()
      window.removeEventListener('hashchange', onHash)
      request.current?.controller.abort()
      request.current = null
    }
    // 注册只随书库加载状态变化；操作端口稳定，回调通过 ref 读取在途请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, getState, dispatch])

  useEffect(() => {
    const pending = request.current
    if (pending && !books.some((book) => book.id === pending.book.id && book.fileData === pending.book.fileData)) stop()
    const book = books.find((item) => item.id === readId(window.location.hash))
    if (!ready || book?.format !== 'pdf' || request.current) return
    const entry = preparedRef.current
    if (entry?.id !== book.id || entry.source !== book.fileData) start(book, window.location.hash, true)
    // 原文件替换后取消旧结果，缓存与进度回写不重新转换。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books, ready])

  return <PreparedContext.Provider value={prepared}>
    {children}
    <Dialog open={Boolean(preparation)} onOpenChange={(open) => { if (!open) cancel() }}>
      <DialogContent className={s.dialog} onInteractOutside={(event) => event.preventDefault()}>
        <DialogTitle>准备 PDF 阅读</DialogTitle>
        <DialogDescription className={s.title}>{preparation?.title}</DialogDescription>
        <p className={s.status} role="status">
          {!preparation?.error && <span className={s.pulse} aria-hidden="true" />}
          {preparation?.error || `正在整理阅读版${preparation?.total ? ` ${preparation.page} / ${preparation.total} 页` : '…'}`}
        </p>
        {preparation?.detail && <details className={s.detail}><summary>查看失败原因</summary><pre>{preparation.detail}</pre></details>}
        <div className={s.actions}>
          <Button variant="outline" onClick={cancel}>取消</Button>
          {preparation?.error && <>
            <Button variant="outline" onClick={() => { const value = request.current; if (value) start(value.book, value.to, value.direct) }}>重试转换</Button>
            <Button onClick={() => { if (request.current) enter(request.current, true) }}>使用原版阅读</Button>
          </>}
        </div>
      </DialogContent>
    </Dialog>
  </PreparedContext.Provider>
}

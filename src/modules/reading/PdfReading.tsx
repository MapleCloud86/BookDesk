import { useEffect, useState, useCallback } from 'react'
import { type Book } from '@/modules/library'
import { usePreparedPdf } from './ReadingEntry'
import { WorkbenchProvider } from './state'
import { bookToDocument, ReadingShell } from './ReadingWorkbench'
import { PdfContext, visiblePdfPage } from './PdfContext'
import { navigate, readerBackTarget } from '@/platform/router'
import { IconArrowLeft } from '@/platform/ui/icons'
import s from './PdfReading.module.css'

/* 原版覆盖在仍挂载的阅读器上，避免切换时丢失字号、批注与段落位置。 */
export function PdfReading({ book }: { book: Book }) {
  const entry = usePreparedPdf(book)
  if (!entry) return <div className={s.missing} role="status">正在准备 PDF 阅读…</div>
  return <PreparedPdfReading book={book} entry={entry} />
}

function PreparedPdfReading({ book, entry }: { book: Book; entry: NonNullable<ReturnType<typeof usePreparedPdf>> }) {
  const result = entry.result
  const [original, setOriginal] = useState(entry.original)
  const [sourcePage, setSourcePage] = useState(1)
  const [fileUrl, setFileUrl] = useState(book.fileUrl)
  useEffect(() => {
    if (!book.fileData) { setFileUrl(book.fileUrl); return }
    try {
      const bytes = Uint8Array.from(atob(book.fileData.split(',')[1] || ''), (char) => char.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      setFileUrl(url)
      return () => URL.revokeObjectURL(url)
    } catch { setFileUrl(undefined) }
  }, [book.fileData, book.fileUrl])
  const showOriginal = useCallback((page?: number) => { setSourcePage(page ?? visiblePdfPage()); setOriginal(true) }, [])
  const ready = Boolean(result?.blocks.length)
  const overlay = !ready || original
  return (
    <PdfContext.Provider value={{ showOriginal }}>
      <div className={s.root} data-pdf-view={overlay ? 'original' : 'reading'}>
        {ready && result && <div className={s.workbench} aria-hidden={overlay || undefined} style={{ visibility: overlay ? 'hidden' : 'visible' }}>
          <WorkbenchProvider key={`${book.id}:${result.metadata.sourceHash}`} documents={[bookToDocument({ ...book, blocks: result.blocks, outline: result.outline })]}>
            <ReadingShell bookId={book.id} />
          </WorkbenchProvider>
        </div>}
        {overlay && <div className={s.original}>
          <header className={s.bar}>
            <button className={s.button} onClick={() => navigate(readerBackTarget().hash)}><IconArrowLeft size={15} />{readerBackTarget().label}</button>
            <span className={s.title}>{book.title}</span>
            {ready && <button className={s.button} onClick={() => setOriginal(false)}>返回阅读版</button>}
            <span className={s.badge}>PDF 原版</span>
          </header>
          {result?.metadata.pageCount && <nav className={s.pages} aria-label="PDF 原页导航">
            <button className={s.button} disabled={sourcePage <= 1} onClick={() => setSourcePage((page) => page - 1)}>上一原页</button>
            <label>原页 <input aria-label="PDF 原页码" type="number" min={1} max={result.metadata.pageCount} value={sourcePage} onChange={(event) => setSourcePage(Math.min(result.metadata.pageCount, Math.max(1, Number(event.target.value) || 1)))} /> / {result.metadata.pageCount}</label>
            <button className={s.button} disabled={sourcePage >= result.metadata.pageCount} onClick={() => setSourcePage((page) => page + 1)}>下一原页</button>
          </nav>}
          {fileUrl ? <iframe key={`${fileUrl}:${sourcePage}`} className={s.frame} src={`${fileUrl}#page=${sourcePage}`} title={`${book.title} · PDF 原版`} /> : <div className={s.missing}>缺少可用的原始 PDF 文件，请返回图书馆重新导入。</div>}
        </div>}
      </div>
    </PdfContext.Provider>
  )
}

import { useEffect, useState } from 'react'
import { WorkbenchProvider } from './state'
import { useBook, readingBlocks, type Book } from '@/modules/library'
import type { Block } from '@/platform/contracts'
import { navigate } from '@/platform/router'
import { PdfReading } from './PdfReading'
import { bookToDocument, ReadingShell } from './ReadingWorkbench'
import s from './ReadingView.module.css'

export { bookToDocument } from './ReadingWorkbench'

export function ReadingView({ bookId }: { bookId: string }) {
  const book = useBook(bookId)

  if (!book) {
    return (
      <div className={s.missing}>
        <p>没有找到这本书。</p>
        <button className={s.pdfBtn} onClick={() => navigate('#/library')}>
          返回图书馆
        </button>
      </div>
    )
  }

  if (book.format === 'pdf') return <PdfReading key={book.id} book={book} />

  return <TextReading key={book.id} book={book} />
}

function TextReading({ book }: { book: Book }) {
  const [prepared, setPrepared] = useState<Block[] | null>(null)
  const [warning, setWarning] = useState(false)
  useEffect(() => {
    let active = true
    void readingBlocks(book).then((blocks) => { if (active) setPrepared(blocks) }, () => {
      if (active) { setPrepared(book.blocks ?? []); setWarning(true) }
    })
    return () => { active = false }
    // 进度变化不重新解析原文件，正文与原文件变化时才需要恢复层次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.fileData, book.blocks])
  if (!prepared) return <div className={s.missing} role="status">正在准备阅读排版…</div>
  const doc = bookToDocument({ ...book, blocks: prepared })
  return (
    <>
      {warning && <p className={s.preparationWarning} role="status">原书排版层次暂未恢复，已显示保存的正文。</p>}
      <WorkbenchProvider key={book.id} documents={[doc]}>
        <ReadingShell bookId={book.id} />
      </WorkbenchProvider>
    </>
  )
}

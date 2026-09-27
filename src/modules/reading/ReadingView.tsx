import { useEffect, useState } from 'react'
import { WorkbenchProvider, useWorkbench } from '@/modules/reading/state'
import { useBook, useLibraryActions } from '@/modules/library'
import { estimateReadingTime } from '@/modules/library'
import type { Book } from '@/modules/library'
import type { Block, OutlineItem, WorkbenchDocument } from '@/platform/contracts'
import { navigate, readerBackTarget } from '@/platform/router'
import { TopBar } from '@/modules/reading/TopBar'
import { StatusBar } from '@/modules/reading/StatusBar'
import { LeftDock, RightDock } from '@/modules/reading/Dock'
import { ReaderHost } from '@/modules/reading/ReaderHost'
import { PanelHostProvider } from '@/platform/panel-host'
import { CommandPalette } from './CommandPalette'
import { IconArrowLeft } from '@/platform/ui/icons'
import appS from '@/app/App.module.css'
import s from './ReadingView.module.css'

/* ============================================================
   阅读视图：书籍 → 文档 → 阅读工作台（阅读器 + 面板）
   ============================================================ */

function buildOutlineFromBlocks(blocks: Block[]): OutlineItem[] {
  const out: OutlineItem[] = []
  for (const b of blocks) {
    if (b.type === 'heading') out.push({ id: `o-${b.id}`, level: b.level, title: b.text, blockId: b.id })
  }
  return out
}

export function bookToDocument(book: Book): WorkbenchDocument {
  const blocks: Block[] =
    book.blocks && book.blocks.length > 0
      ? book.blocks
      : [
          {
            id: `${book.id}-empty`,
            type: 'paragraph',
            text: '（这本书暂未收录正文。若为导入书籍，刷新页面后请重新导入；若为示例书目，可导入真实的 EPUB / PDF 阅读。）',
          },
        ]
  return {
    id: book.id,
    title: book.title,
    subtitle: book.author,
    kind: 'book',
    authors: book.author ? [book.author] : undefined,
    source: book.publisher,
    tags: book.tags,
    createdAt: book.addedAt,
    readingTime: estimateReadingTime(book),
    progress: book.progress,
    cover: { hue: book.cover.color, glyph: book.cover.glyph, gradient: book.cover.gradient },
    blocks,
    outline: book.outline && book.outline.length > 0 ? book.outline : buildOutlineFromBlocks(blocks),
    references: book.references ?? [],
  }
}

/* ---------------- PDF 阅读 ---------------- */

function PdfReading({ book }: { book: Book }) {
  const [fileUrl, setFileUrl] = useState(book.fileUrl)
  useEffect(() => {
    if (!book.fileData) { setFileUrl(book.fileUrl); return }
    const binary = atob(book.fileData.split(',')[1] || '')
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [book.fileData, book.fileUrl])
  return (
    <div className={s.pdfRoot}>
      <header className={s.pdfBar}>
        <button className={s.backBtn} onClick={() => navigate(readerBackTarget().hash)}>
          <IconArrowLeft size={15} />
          {readerBackTarget().label}
        </button>
        <span className={s.pdfTitle}>{book.title}</span>
        <span className={s.pdfFormat}>PDF</span>
      </header>
      {fileUrl ? (
        <iframe className={s.pdfFrame} src={fileUrl} title={book.title} />
      ) : (
        <div className={s.pdfMissing}>
          <p>这本书缺少原始 PDF 文件，请重新导入以保存正文。</p>
          <button className={s.pdfBtn} onClick={() => navigate('#/library')}>
            返回图书馆重新导入
          </button>
        </div>
      )}
    </div>
  )
}

/* ---------------- 文本 / EPUB 阅读工作台 ---------------- */

function ReadingShell({ bookId }: { bookId: string }) {
  const { state, dispatch } = useWorkbench()
  const { dispatch: libDispatch } = useLibraryActions()

  // 同步阅读进度回书库
  const doc = state.documents.find((d) => d.id === bookId)
  const progress = doc?.progress ?? 0
  useEffect(() => {
    if (doc) libDispatch({ type: 'set-progress', id: bookId, progress: doc.progress })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progress, bookId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        dispatch({ type: 'toggle-command' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dispatch])

  // 面板宿主契约：面板插件通过它拿到当前文档与跳转入口，不 import 本模块的 store
  const panelHost = {
    document: state.documents.find((d) => d.id === state.activeDocumentId) ?? null,
    activeAnnotationId: state.activeAnnotationId,
    setActiveAnnotation: (id: string | null) => dispatch({ type: 'set-active-annotation', id }),
    jumpToAnnotation: (id: string) => dispatch({ type: 'jump-to-annotation', id }),
  }

  return (
    <PanelHostProvider value={panelHost}>
    <div className={appS.app}>
      <TopBar />
      <div className={appS.body}>
        {state.leftOpen && <LeftDock />}
        <main className={appS.main}>
          <ReaderHost />
        </main>
        {state.rightOpen && <RightDock />}
      </div>
      <StatusBar />
      {/* 命令面板目前只挂在阅读页（主界面尚无 ⌘K 入口）；将来壳层要用再上移到 platform/ui */}
      {state.commandOpen && <CommandPalette />}
    </div>
    </PanelHostProvider>
  )
}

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

  if (book.format === 'pdf') return <PdfReading book={book} />

  const doc = bookToDocument(book)
  return (
    <WorkbenchProvider key={book.id} documents={[doc]}>
      <ReadingShell bookId={book.id} />
    </WorkbenchProvider>
  )
}

import { useEffect } from 'react'
import { useWorkbench } from '@/modules/reading/state'
import { useLibraryActions } from '@/modules/library'
import { estimateReadingTime } from '@/modules/library'
import type { Book } from '@/modules/library'
import type { Block, OutlineItem, WorkbenchDocument } from '@/platform/contracts'
import { TopBar } from '@/modules/reading/TopBar'
import { StatusBar } from '@/modules/reading/StatusBar'
import { LeftDock, RightDock } from '@/modules/reading/Dock'
import { ReaderHost } from '@/modules/reading/ReaderHost'
import { PanelHostProvider } from '@/platform/panel-host'
import { CommandPalette } from './CommandPalette'
import appS from '@/app/App.module.css'


/* 书籍到文档的映射与统一阅读外壳，EPUB / 文本 / PDF 共用。 */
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

/* ---------------- 统一阅读工作台 ---------------- */

export function ReadingShell({ bookId }: { bookId: string }) {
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

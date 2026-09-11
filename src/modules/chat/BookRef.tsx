import { useLibraryActions, useLibrarySelector } from '@/modules/library'
import { FORMAT_LABEL, type Book } from '@/modules/library'
import { cn } from '@/platform/utils'
import { resolveBookByTitle } from './mentions'

/* ============================================================
   书籍实体（对话里的书名引用）
   · full（正文小芯片）：DSH 的引用芯片规格 —— 22px 高 / 圆角 6 / 内联 flex
   · token（输入框）：宽度钉在原文 token 上，保证与 textarea 对齐
   · card（助手回答里的书籍实体）：更大的卡片，含封面、作者、分类与阅读状态
   解析规则统一在 mentions.ts（@《书名》）；助手自然写出的《书名》由 BookMention
   判定：**查得到才成卡片，查不到保持原文**，免得把《论语》这类不在库里的书名
   画成失效标记。
   ============================================================ */

/** 阅读状态的人话（与工具输出、图书馆列表同一口径） */
function progressText(progress: number): string {
  if (progress >= 1) return '读完'
  if (progress > 0) return `在读 ${Math.round(progress * 100)}%`
  return '未读'
}

export function BookRef({
  title,
  book: given,
  className,
  /** 输入框镜像层用：把芯片宽度钉成原文 token 的实测宽度，保证与 textarea 对齐 */
  fixedWidth,
  dataRef,
  as = 'span',
  variant = 'full',
  /** 卡片里展示的批注数（由调用方算好，避免每张卡片各扫一遍批注） */
  noteCount,
}: {
  title: string
  /** 已解析的实体（未传则按标题在书库里查） */
  book?: Book
  className?: string
  fixedWidth?: number
  /** 输入框镜像层用：输出 data 标记，便于按 token 宽度做补偿 */
  dataRef?: boolean
  /** 输入框里不需要跳转，用纯展示 */
  as?: 'span' | 'static'
  variant?: 'full' | 'token' | 'card'
  noteCount?: number
}) {
  const books = useLibrarySelector((s) => s.books)
  const categories = useLibrarySelector((s) => s.categories)
  const { dispatch } = useLibraryActions()
  const book = given ?? resolveBookByTitle(title, books)
  const valid = !!book

  const inspect = valid
    ? (e: { stopPropagation: () => void }) => {
        e.stopPropagation()
        // 不直接进阅读页：在右侧属性栏展示这本书的数据（复用图书馆的属性页）
        dispatch({ type: 'inspect-book', id: book!.id })
      }
    : undefined

  if (variant === 'card') {
    // 命中才走卡片；未命中由 BookMention 兜住原文，这里只做防御
    if (!book) return <span className="dsh-bookcard-missing">《{title}》</span>
    const categoryName = categories.find((c) => c.id === book.category)?.name ?? '未分类'
    return (
      <span
        className={cn('dsh-bookcard', className)}
        role="link"
        tabIndex={0}
        title={`《${book.title}》· 点击在右侧查看属性`}
        onClick={inspect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            inspect?.(e)
          }
        }}
      >
        <span
          className="dsh-bookcard-cover"
          aria-hidden
          style={book.cover.image ? undefined : { background: book.cover.gradient ?? book.cover.color }}
        >
          {book.cover.image ? <img src={book.cover.image} alt="" /> : (book.cover.glyph ?? '书')}
        </span>
        <span className="dsh-bookcard-main">
          <span className="dsh-bookcard-title">{book.title}</span>
          <span className="dsh-bookcard-sub">
            {book.author || '佚名'}
            <span className="dsh-bookcard-dot">·</span>
            {categoryName}
          </span>
          <span className="dsh-bookcard-meta">
            <span className="dsh-bookcard-tag">{FORMAT_LABEL[book.format]}</span>
            <span className="dsh-bookcard-tag">{progressText(book.progress)}</span>
            {book.rating ? <span className="dsh-bookcard-tag">{book.rating} 星</span> : null}
            {noteCount ? <span className="dsh-bookcard-tag">批注 {noteCount}</span> : null}
          </span>
        </span>
      </span>
    )
  }

  return (
    <span
      className={cn(
        'dsh-bookref',
        variant === 'token' && 'dsh-bookref-token',
        !valid && 'dsh-bookref-invalid',
        className,
      )}
      title={
        valid
          ? `《${book!.title}》· ${book!.author || '佚名'} · ${FORMAT_LABEL[book!.format]}${
              book!.tags.length ? ` · ${book!.tags.join(' / ')}` : ''
            }${as === 'static' ? '' : '（点击在右侧查看属性）'}`
          : `书库里没有《${title}》`
      }
      onClick={valid ? inspect : undefined}
      role={valid && as !== 'static' ? 'link' : undefined}
      data-valid={valid ? 'true' : 'false'}
      {...(dataRef ? { 'data-draft-ref': 'true', 'data-book-title': title } : {})}
      style={fixedWidth ? { width: `${fixedWidth}px`, maxWidth: 'none' } : undefined}
    >
      {(
        <span
          className="dsh-bookref-icon"
          aria-hidden
          style={
            book
              ? book.cover.image
                ? undefined
                : { background: book.cover.gradient ?? book.cover.color }
              : undefined
          }
        >
          {book?.cover.image ? <img src={book.cover.image} alt="" /> : (book?.cover.glyph ?? '书')}
        </span>
      )}
      <span className="dsh-bookref-label">{title}</span>
    </span>
  )
}

/**
 * 助手回答里的书籍实体：`《书名》` 命中库里的书才渲染成卡片，否则保留原文。
 *
 * 与 BookRef 的区别正在这里 —— `@《书名》` 是用户显式提及，查不到也该以失效样式
 * 提示；而模型自然写出的书名大量来自引用与常识（《论语》《庄子》），一律芯片化会
 * 让正常文章挂满失效标记。
 */
export function BookMention({ title, variant = 'card' }: { title: string; variant?: 'card' | 'full' }) {
  const books = useLibrarySelector((s) => s.books)
  const annotations = useLibrarySelector((s) => s.annotations)
  const book = resolveBookByTitle(title, books)
  if (!book) return <>《{title}》</>
  if (variant === 'full') return <BookRef title={book.title} book={book} />
  const noteCount = annotations.filter((a) => a.documentId === book.id).length
  return <BookRef title={book.title} book={book} variant="card" noteCount={noteCount} />
}

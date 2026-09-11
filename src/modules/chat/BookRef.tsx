import { useLibraryActions, useLibrarySelector } from '@/modules/library'
import { FORMAT_LABEL, type Book } from '@/modules/library'
import { cn } from '@/platform/utils'

/* ============================================================
   书籍实体（对话里的 @ 引用）
   · 正文：DSH 的引用芯片规格（22px 高 / 圆角 6 / 内联 flex / 240px 截断）
   · 书案的差异化：芯片左侧带书的封面色块与封面单字，颜色可辨
   解析规则统一在 mentions.ts：@《书名》
   ============================================================ */

export function BookRef({
  title,
  book: given,
  className,
  /** 输入框镜像层用：把芯片宽度钉成原文 token 的实测宽度，保证与 textarea 对齐 */
  fixedWidth,
  dataRef,
  as = 'span',
  variant = 'full',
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
  /**
   * full（正文）：带封面色块，书名完整显示、必要时在芯片内换行
   * token（输入框）：只留 @ + 书名，宽度钉在原文 token 上，书名必定放得下
   */
  variant?: 'full' | 'token'
}) {
  const books = useLibrarySelector((s) => s.books)
  const { dispatch } = useLibraryActions()
  const book = given ?? books.find((b) => b.title === title)
  const valid = !!book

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
      onClick={
        valid
          ? (e) => {
              e.stopPropagation()
              // 不直接进阅读页：在右侧属性栏展示这本书的数据（复用图书馆的属性页）
              dispatch({ type: 'inspect-book', id: book!.id })
            }
          : undefined
      }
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

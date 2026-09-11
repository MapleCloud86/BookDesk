import { useState } from 'react'
import { BookOpen, Plus, Trash2, X } from 'lucide-react'
import {
  useLibraryActions,
  useLibrarySelector,
  useSelectedBooks,
} from './store'
import { navigate } from '@/platform/router'
import { Cover, FormatBadge, Progress, Stars, TagChips, formatDate } from './parts'
import { formatBytes } from './books'
import type { Book } from './types'
import { Button } from '@/platform/ui/button'
import { ConfirmDialog } from '@/platform/ui/confirm-dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/platform/ui/select'
import s from './Inspector.module.css'
import { useRenderProbe } from '@/platform/dev-profiler'

/* ============================================================
   右侧：书籍属性（单本）/ 批量操作（多选）· shadcn 风格
   ============================================================ */

/**
 * 删除确认：把「点删除 → 确认 → dispatch」这段复用给单本与多本两个视图。
 * 走 shadcn Dialog（ConfirmDialog），不再是系统弹窗 —— 与删除对话统一。
 */
function useDeleteBooks() {
  const { dispatch } = useLibraryActions()
  const [pending, setPending] = useState<{ ids: string[]; label: string } | null>(null)
  const dialog = (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) setPending(null)
      }}
      title={`删除${pending?.label ?? ''}？`}
      description="书籍与其批注会一并删除，此操作不可撤销。"
      confirmLabel="删除"
      destructive
      onConfirm={() => {
        if (pending) dispatch({ type: 'delete-books', ids: pending.ids })
      }}
    />
  )
  return { requestDelete: setPending, dialog }
}

function Field({ label, value }: { label: string; value?: string | number }) {
  if (value === undefined || value === null || value === '') return null
  return (
    <div className={s.field}>
      <span className={s.fieldLabel}>{label}</span>
      <span className={s.fieldValue}>{String(value)}</span>
    </div>
  )
}

function TagEditor({ book }: { book: Book }) {
  const { dispatch } = useLibraryActions()
  const [v, setV] = useState('')
  const commit = () => {
    if (v.trim()) dispatch({ type: 'add-tag', id: book.id, tag: v })
    setV('')
  }
  return (
    <div className={s.tagEditor}>
      <TagChips tags={book.tags} onRemove={(t) => dispatch({ type: 'remove-tag', id: book.id, tag: t })} />
      <div className={s.tagInputRow}>
        <input
          className={s.tagInput}
          placeholder="添加标签…"
          value={v}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
        <Button
          size="icon"
          className="h-8 w-8 shrink-0"
          disabled={!v.trim()}
          onClick={commit}
          aria-label="添加标签"
        >
          <Plus className="size-4" />
        </Button>
      </div>
    </div>
  )
}

function Single({ book }: { book: Book }) {
  const { dispatch } = useLibraryActions()
  const { requestDelete, dialog: deleteDialog } = useDeleteBooks()
  const categories = useLibrarySelector((s) => s.categories)
  return (
    <div className={s.single}>
    {deleteDialog}
      <div className={s.hero}>
        <Cover book={book} size="hero" />
        <div className={s.heroMain}>
          <div className={s.title} title={book.title}>
            {book.title}
          </div>
          <div className={s.author} title={book.author}>
            {book.author || '佚名'}
          </div>
          <div className={s.badgeRow}>
            <FormatBadge format={book.format} />
          </div>
        </div>
      </div>

      <div className={s.actions}>
        <Button
          className="flex-1"
          onClick={() => {
            dispatch({ type: 'open-book', id: book.id })
            navigate(`#/read/${encodeURIComponent(book.id)}`)
          }}
        >
          <BookOpen className="size-4" />
          开始阅读
        </Button>
        <Button
          variant="outline"
          onClick={() => requestDelete({ ids: [book.id], label: `《${book.title}》` })}
          className="text-destructive hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </Button>
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>进度</div>
        <Progress value={book.progress} />
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>评分</div>
        <Stars value={book.rating} onRate={(r) => dispatch({ type: 'set-rating', id: book.id, rating: r })} />
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>分类</div>
        <Select
          value={book.category}
          onValueChange={(v) => dispatch({ type: 'set-book-category', id: book.id, category: v })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>标签</div>
        <TagEditor book={book} />
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>元数据</div>
        <Field label="出版社" value={book.publisher} />
        <Field label="年份" value={book.publishedYear} />
        <Field label="语言" value={book.language} />
        <Field label="ISBN" value={book.isbn} />
        <Field label="文件大小" value={formatBytes(book.fileSize)} />
        <Field label="添加时间" value={formatDate(book.addedAt)} />
        <Field label="最近阅读" value={formatDate(book.lastOpenedAt)} />
      </div>

      {book.description && (
        <div className={s.section}>
          <div className={s.sectionTitle}>简介</div>
          <p className={s.desc}>{book.description}</p>
        </div>
      )}
    </div>
  )
}

function Batch({ books }: { books: Book[] }) {
  const { dispatch } = useLibraryActions()
  const { requestDelete, dialog: deleteDialog } = useDeleteBooks()
  const categories = useLibrarySelector((s) => s.categories)
  const [tag, setTag] = useState('')
  const [cat, setCat] = useState('')
  const applyTag = (t: string) => {
    books.forEach((b) => dispatch({ type: 'add-tag', id: b.id, tag: t }))
  }

  return (
    <div className={s.batch}>
    {deleteDialog}
      <div className={s.batchHead}>
        <span>已选 {books.length} 本</span>
        <Button variant="ghost" size="icon" className="size-7" onClick={() => dispatch({ type: 'clear-selection' })}>
          <X className="size-4" />
        </Button>
      </div>

      <div className={s.batchList}>
        {books.slice(0, 6).map((b) => (
          <div key={b.id} className={s.batchItem}>
            <Cover book={b} size="sm" />
            <span className={s.batchTitle}>{b.title}</span>
          </div>
        ))}
        {books.length > 6 && <div className={s.batchMore}>…还有 {books.length - 6} 本</div>}
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>批量标签</div>
        <div className={s.tagInputRow}>
          <input
            className={s.tagInput}
            placeholder="添加到所有选中书籍…"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && tag.trim() && applyTag(tag.trim())}
          />
          <Button size="icon" className="h-8 w-8 shrink-0" disabled={!tag.trim()} onClick={() => applyTag(tag.trim())}>
            <Plus className="size-4" />
          </Button>
        </div>
      </div>

      <div className={s.section}>
        <div className={s.sectionTitle}>移动到分类</div>
        <div className={s.batchRow}>
          <Select value={cat} onValueChange={setCat}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="选择分类…" />
            </SelectTrigger>
            <SelectContent>
              {categories.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="secondary"
            className="shrink-0"
            disabled={!cat}
            onClick={() => {
              books.forEach((b) => dispatch({ type: 'set-book-category', id: b.id, category: cat }))
              setCat('')
            }}
          >
            应用
          </Button>
        </div>
      </div>

      <div className={s.actions}>
        <Button
          variant="outline"
          className="flex-1 text-destructive hover:text-destructive"
          onClick={() =>
            requestDelete({ ids: books.map((b) => b.id), label: `选中的 ${books.length} 本书` })
          }
        >
          <Trash2 className="size-4" />
          删除
        </Button>
      </div>
    </div>
  )
}

export function Inspector({
  /** 指定要检视的书（不传则用图书馆列表的选中项） */
  bookIds,
  /** 传了则显示关闭按钮（对话右侧的属性栏用） */
  onClose,
}: {
  bookIds?: string[]
  onClose?: () => void
}) {
  useRenderProbe('inspector')
  const selectedBooks = useSelectedBooks()
  const allBooks = useLibrarySelector((s) => s.books)
  const books = bookIds
    ? bookIds
        .map((id) => allBooks.find((b) => b.id === id))
        .filter((b): b is Book => !!b)
    : selectedBooks
  if (books.length === 0) return null

  return (
    <div className={s.root}>
      {onClose && (
        <div className={s.paneHead}>
          <span className={s.paneTitle}>书籍属性</span>
          <Button variant="ghost" size="icon" className="size-6" title="关闭" onClick={onClose}>
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      {books.length === 1 ? <Single book={books[0]} /> : <Batch books={books} />}
    </div>
  )
}

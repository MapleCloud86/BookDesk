import { useState, type CSSProperties, type MouseEvent } from 'react'
import { BookOpen, MoreHorizontal, Star, Trash2 } from 'lucide-react'
import { useLibraryActions, useLibrarySelector, useSelection, useVisibleBooks } from './store'
import type { LibraryActions } from './store'
import type { Category } from './types'
import { navigate } from '@/platform/router'
import type { Book } from './types'
import { Cover, FormatBadge, Progress, Stars, TagChips, formatDate } from './parts'
import { Button } from '@/platform/ui/button'
import { ConfirmDialog } from '@/platform/ui/confirm-dialog'
import { Checkbox } from '@/platform/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/platform/ui/dropdown-menu'
import s from './views.module.css'
import { useRenderProbe } from '@/platform/dev-profiler'

/* ============================================================
   书库中间列表视图：表格 / 列表 / 卡片（shadcn 行交互控件）
   ============================================================ */

function categoryName(categories: Category[], id: string): string {
  return categories.find((c) => c.id === id)?.name ?? '未分类'
}

function isMulti(e: MouseEvent): boolean {
  return e.metaKey || e.ctrlKey || e.shiftKey
}

function openBook(id: string, dispatch: LibraryActions['dispatch']) {
  dispatch({ type: 'open-book', id })
  navigate(`#/read/${encodeURIComponent(id)}`)
}

/* ---- 行操作菜单（shadcn DropdownMenu） ---- */

function RowMenu({ book }: { book: Book }) {
  const { dispatch } = useLibraryActions()
  /** 删除走 shadcn Dialog（与删除对话、删除书籍的属性栏入口统一） */
  const [confirmDelete, setConfirmDelete] = useState(false)
  return (
    <>
    <ConfirmDialog
      open={confirmDelete}
      onOpenChange={setConfirmDelete}
      title={`删除《${book.title}》？`}
      description="书籍与其批注会一并删除，此操作不可撤销。"
      confirmLabel="删除"
      destructive
      onConfirm={() => dispatch({ type: 'delete-books', ids: [book.id] })}
    />
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground hover:text-foreground"
          aria-label="更多操作"
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={() => openBook(book.id, dispatch)}>
          <BookOpen />
          阅读
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => dispatch({ type: 'select', id: book.id })}>
          <Star />
          查看详情
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={() => setConfirmDelete(true)}
        >
          <Trash2 />
          删除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  )
}

function useHandlers() {
  const { dispatch } = useLibraryActions()
  return {
    select: (e: MouseEvent, id: string) => {
      if (isMulti(e)) dispatch({ type: 'toggle-select', id })
      else dispatch({ type: 'select', id })
    },
    toggle: (id: string) => dispatch({ type: 'toggle-select', id }),
    open: (id: string) => openBook(id, dispatch),
  }
}

/* ---------------- 表格视图 ---------------- */

export function TableView() {
  useRenderProbe('table')
  const { groups } = useVisibleBooks()
  const selectedIds = useSelection()
  const categories = useLibrarySelector((s) => s.categories)
  const h = useHandlers()

  return (
    <div className={s.tableScroll}>
      <table className={s.table}>
        <thead>
          <tr>
            <th className={s.colCheck}>
              <span className="sr-only">选择</span>
            </th>
            <th>书名</th>
            <th>作者</th>
            <th>格式</th>
            <th>分类</th>
            <th>标签</th>
            <th>进度</th>
            <th>评分</th>
            <th className={s.colDate}>添加</th>
            <th className={s.colActions} />
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.key}>
            {g.key !== 'all' && groups.length > 1 && (
              <tr className={s.groupRow}>
                <td colSpan={10}>{g.label} · {g.books.length}</td>
              </tr>
            )}
            {g.books.map((b, i) => {
              const sel = selectedIds.includes(b.id)
              return (
                <tr
                  key={b.id}
                  data-book-id={b.id}
                  style={{ '--i': i } as CSSProperties}
                  className={`${s.row} anim-item ${sel ? s.rowSelected : ''}`}
                  onClick={(e) => h.select(e, b.id)}
                  onDoubleClick={() => h.open(b.id)}
                >
                  <td className={s.colCheck} onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={sel}
                      onCheckedChange={() => h.toggle(b.id)}
                      aria-label={`选择 ${b.title}`}
                    />
                  </td>
                  <td>
                    <div className={s.titleCell}>
                      <Cover book={b} size="sm" />
                      <span className={s.titleText}>{b.title}</span>
                    </div>
                  </td>
                  <td className={s.muted}>{b.author}</td>
                  <td><FormatBadge format={b.format} /></td>
                  <td className={s.muted}>{categoryName(categories, b.category)}</td>
                  <td><TagChips tags={b.tags.slice(0, 2)} /></td>
                  <td><Progress value={b.progress} /></td>
                  <td><Stars value={b.rating} /></td>
                  <td className={s.muted}>{formatDate(b.addedAt)}</td>
                  <td className={s.colActions} onClick={(e) => e.stopPropagation()}>
                    <div className={s.actionsWrap}>
                      <RowMenu book={b} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        ))}
      </table>
    </div>
  )
}

/* ---------------- 列表视图 ---------------- */

export function ListView() {
  useRenderProbe('list')
  const { groups } = useVisibleBooks()
  const selectedIds = useSelection()
  const categories = useLibrarySelector((s) => s.categories)
  const h = useHandlers()

  return (
    <div className={s.listScroll}>
      {groups.map((g) => (
        <div key={g.key} className={s.listGroup}>
          {g.key !== 'all' && groups.length > 1 && (
            <div className={s.listGroupHead}>
              {g.label} <span>{g.books.length}</span>
            </div>
          )}
          {g.books.map((b, i) => {
            const sel = selectedIds.includes(b.id)
            return (
              <div
                key={b.id}
                data-book-id={b.id}
                style={{ '--i': i } as CSSProperties}
                className={`${s.listRow} group anim-item ${sel ? s.rowSelected : ''}`}
                onClick={(e) => h.select(e, b.id)}
                onDoubleClick={() => h.open(b.id)}
              >
                <div onClick={(e) => e.stopPropagation()} className="flex items-center">
                  <Checkbox
                    checked={sel}
                    onCheckedChange={() => h.toggle(b.id)}
                    aria-label={`选择 ${b.title}`}
                  />
                </div>
                <Cover book={b} size="md" />
                <div className={s.listMain}>
                  <div className={s.listTitleLine}>
                    <span className={s.listTitle}>{b.title}</span>
                    <FormatBadge format={b.format} />
                  </div>
                  <div className={s.listMeta}>{b.author} · {categoryName(categories, b.category)}</div>
                  <TagChips tags={b.tags.slice(0, 3)} />
                </div>
                <div className={s.listRight}>
                  <Progress value={b.progress} />
                  <Stars value={b.rating} />
                </div>
                <div
                  className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                  onClick={(e) => e.stopPropagation()}
                >
                  <RowMenu book={b} />
                </div>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/* ---------------- 卡片视图 ---------------- */

export function CardView() {
  useRenderProbe('card')
  const { groups } = useVisibleBooks()
  const selectedIds = useSelection()
  const h = useHandlers()

  return (
    <div className={s.cardScroll}>
      {groups.map((g) => (
        <div key={g.key} className={s.cardGroup}>
          {g.key !== 'all' && groups.length > 1 && (
            <div className={s.listGroupHead}>
              {g.label} <span>{g.books.length}</span>
            </div>
          )}
          <div className={s.cardGrid}>
            {g.books.map((b, i) => {
              const sel = selectedIds.includes(b.id)
              return (
                <div
                  key={b.id}
                  data-book-id={b.id}
                  style={{ '--i': i } as CSSProperties}
                  className={`${s.card} group anim-item ${sel ? s.cardSelected : ''}`}
                  onClick={(e) => h.select(e, b.id)}
                  onDoubleClick={() => h.open(b.id)}
                >
                  <div className={s.cardCoverWrap}>
                    <Cover book={b} size="lg" />
                    <div className={s.cardCheck} onClick={(e) => e.stopPropagation()}>
                      <span className="grid place-content-center rounded-md bg-black/30 p-0.5">
                        <Checkbox
                          checked={sel}
                          onCheckedChange={() => h.toggle(b.id)}
                          aria-label={`选择 ${b.title}`}
                          className="size-3.5 border-white/70"
                        />
                      </span>
                    </div>
                    <div className={s.cardHover} onClick={(e) => e.stopPropagation()}>
                      <Button
                        size="sm"
                        className="gap-1.5"
                        onClick={(e) => {
                          e.stopPropagation()
                          h.open(b.id)
                        }}
                      >
                        <BookOpen className="size-3.5" />
                        阅读
                      </Button>
                    </div>
                  </div>
                  <div className={s.cardBody}>
                    <div className={s.cardTitle}>{b.title}</div>
                    <div className={s.cardAuthor}>{b.author}</div>
                    <div className={s.cardMetaRow}>
                      <FormatBadge format={b.format} />
                      <Progress value={b.progress} />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

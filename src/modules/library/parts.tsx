import type { Book } from './types'
import { FORMAT_LABEL } from './types'
import s from './parts.module.css'

/* ============================================================
   书案 · 书籍视图通用零件
   ============================================================ */

export function Cover({
  book,
  size = 'md',
}: {
  book: Book
  /** sm/md：列表缩略 · lg：撑满容器（卡片） · hero：属性栏固定缩略图 */
  size?: 'sm' | 'md' | 'lg' | 'hero'
}) {
  const img = book.cover.image
  return (
    <span
      className={s.cover}
      data-size={size}
      style={img ? undefined : { background: book.cover.gradient ?? book.cover.color }}
      aria-hidden
    >
      {img ? <img className={s.coverImg} src={img} alt="" loading="lazy" /> : book.cover.glyph}
    </span>
  )
}

export function FormatBadge({ format }: { format: Book['format'] }) {
  return (
    <span className={s.formatBadge} data-format={format}>
      {FORMAT_LABEL[format]}
    </span>
  )
}

export function Progress({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  return (
    <span className={s.progress}>
      <span className={s.progressTrack}>
        <span className={s.progressFill} style={{ width: `${pct}%` }} />
      </span>
      <span className={s.progressNum}>{pct}%</span>
    </span>
  )
}

export function Stars({ value, onRate }: { value?: number; onRate?: (v: number) => void }) {
  const n = Math.round(value ?? 0)
  return (
    <span className={s.stars}>
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          className={`${s.star} ${i <= n ? s.starOn : ''}`}
          disabled={!onRate}
          onClick={onRate ? (e) => { e.stopPropagation(); onRate(i) } : undefined}
          aria-label={`${i} 星`}
        >
          ★
        </button>
      ))}
    </span>
  )
}

export function TagChips({
  tags,
  onRemove,
}: {
  tags: string[]
  onRemove?: (tag: string) => void
}) {
  if (tags.length === 0) return null
  return (
    <span className={s.tags}>
      {tags.map((t) => (
        <span key={t} className={s.tag}>
          {t}
          {onRemove && (
            <button className={s.tagX} onClick={(e) => { e.stopPropagation(); onRemove(t) }} aria-label={`移除标签 ${t}`}>
              ×
            </button>
          )}
        </span>
      ))}
    </span>
  )
}

export function formatDate(ts?: number): string {
  if (!ts) return '—'
  const d = new Date(ts)
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return sameYear ? `${mm}-${dd}` : `${d.getFullYear()}-${mm}-${dd}`
}

import { useEffect, useRef } from 'react'
import { usePanelHost } from '@/platform/panel-host'
import { useNotes } from './index'
import { registerPanel } from '@/platform/registry'
import type { Annotation } from '@/modules/notes'
import { IconTrash } from '@/platform/ui/icons'
import s from './panel.module.css'

const COLOR_VAR: Record<Annotation['color'], string> = {
  accent: 'var(--accent)',
  structural: 'var(--structural)',
  gold: 'var(--gold)',
}

function NoteItem({
  ann,
  active,
  onSelect,
  onChange,
  onDelete,
}: {
  ann: Annotation
  active: boolean
  onSelect: () => void
  onChange: (note: string) => void
  onDelete: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const fresh = ann.note === ''

  useEffect(() => {
    if (active && fresh) ref.current?.focus()
  }, [active, fresh])

  return (
    <div className={`${s.note} ${active ? s.noteActive : ''}`}>
      <div className={s.noteHead}>
        <button className={s.quoteBtn} onClick={onSelect} title="定位到正文">
          <span className={s.dot} style={{ background: COLOR_VAR[ann.color] }} />
          <span className={s.quote}>{ann.quote}</span>
        </button>
        <button className={s.delete} onClick={onDelete} title="删除批注">
          <IconTrash size={13} />
        </button>
      </div>
      <textarea
        ref={ref}
        className={s.textarea}
        placeholder="写下你的想法…"
        value={ann.note}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

export function NotesPanel() {
  const host = usePanelHost()
  const notes = useNotes()

  if (!host.document) {
    return <div className={s.empty}>打开一篇文档后，这里会显示批注。</div>
  }

  const anns = notes.byDocument(host.document.id)

  return (
    <div className={s.root}>
      <div className={s.head}>
        <span>批注</span>
        <span className={s.count}>{anns.length}</span>
      </div>
      <div className={s.list}>
        {anns.length === 0 ? (
          <div className={s.emptyInner}>
            <p>还没有批注。</p>
            <p className={s.hint}>在正文中选中一段文字，点「写批注」或选择一个颜色划线。</p>
          </div>
        ) : (
          anns.map((a) => (
            <NoteItem
              key={a.id}
              ann={a}
              active={a.id === host.activeAnnotationId}
              onSelect={() => host.jumpToAnnotation(a.id)}
              onChange={(note) => notes.updateNote(a.id, note)}
              onDelete={() => notes.remove(a.id)}
            />
          ))
        )}
      </div>
    </div>
  )
}

export function registerNotes() {
  registerPanel({
    id: 'notes',
    name: '批注',
    icon: 'notes',
    slot: 'right',
    order: 20,
    defaultOpen: true,
    component: NotesPanel,
  })
}

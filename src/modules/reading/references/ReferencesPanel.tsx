import { useWorkbench } from '@/modules/reading/state'
import { registerPanel } from '@/platform/registry'
import s from './ReferencesPanel.module.css'

export function ReferencesPanel() {
  const { activeDocument } = useWorkbench()

  if (!activeDocument) {
    return <div className={s.empty}>打开一篇文档后，这里会显示引用。</div>
  }

  const refs = activeDocument.references ?? []

  if (refs.length === 0) {
    return (
      <div className={s.empty}>
        <p>本文没有列出引用。</p>
      </div>
    )
  }

  return (
    <div className={s.root}>
      <div className={s.head}>
        <span>引用</span>
        <span className={s.count}>{refs.length}</span>
      </div>
      <ul className={s.list}>
        {refs.map((r) => (
          <li key={r.id} className={s.item}>
            <span className={s.label}>{r.label}</span>
            <span className={s.text}>{r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function registerReferences() {
  registerPanel({
    id: 'references',
    name: '引用',
    icon: 'reference',
    slot: 'right',
    order: 30,
    defaultOpen: true,
    component: ReferencesPanel,
  })
}

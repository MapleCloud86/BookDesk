import { useState } from 'react'
import { useWorkbench } from '@/modules/reading/state'
import { registerPanel } from '@/platform/registry'
import { navigate } from '@/platform/router'
import { IconArrowLeft } from '@/platform/ui/icons'
import s from './TocPanel.module.css'

/* ============================================================
   目录面板（阅读视图 · left 插槽）
   显示当前书籍的章节大纲，点击跳转正文。
   ============================================================ */

export function TocPanel() {
  const { activeDocument } = useWorkbench()
  const [activeId, setActiveId] = useState<string | null>(null)

  if (!activeDocument) {
    return <div className={s.empty}>暂无内容</div>
  }

  const items = activeDocument.outline

  const go = (blockId: string) => {
    setActiveId(blockId)
    document.getElementById(blockId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className={`${s.root} anim-side`}>
      <div className={s.head}>
        <button className={s.back} onClick={() => navigate('#/library')} title="返回图书馆">
          <IconArrowLeft size={15} />
        </button>
        <span className={s.headTitle}>目录</span>
        <span className={s.count}>{items.length}</span>
      </div>
      <nav className={s.nav}>
        {items.map((item) => (
          <button
            key={item.id}
            className={`${s.item} ${activeId === item.blockId ? s.itemActive : ''}`}
            style={{ paddingLeft: `${12 + (item.level - 1) * 14}px` }}
            onClick={() => go(item.blockId)}
          >
            <span className={s.label}>{item.title}</span>
          </button>
        ))}
        {items.length === 0 && <div className={s.emptyInner}>这本书没有目录</div>}
      </nav>
    </div>
  )
}

export function registerToc() {
  registerPanel({
    id: 'toc',
    name: '目录',
    icon: 'outline',
    slot: 'left',
    order: 0,
    defaultOpen: true,
    component: TocPanel,
  })
}

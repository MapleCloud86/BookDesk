import { useEffect, useMemo, useRef, useState } from 'react'
import { useWorkbench } from '@/modules/reading/state'
import { registerPanel } from '@/platform/registry'
import { navigate } from '@/platform/router'
import { IconArrowLeft } from '@/platform/ui/icons'
import s from './TocPanel.module.css'
import { scrollReaderToElement } from '../reader/navigation'

/* ============================================================
   目录面板（阅读视图 · left 插槽）
   显示当前书籍的章节大纲，点击跳转正文。

   导入书（EPUB）的目录来自书自己声明的 nav / ncx，层级深、
   条目多（动辄两三百条），所以这里做三件事：
   · 层级缩进压平到面板能容纳的宽度；
   · 正文滚动时反查当前章节（scroll-spy），并把当前项滚进视野；
   · 目录里指向书中不存在文件的条目（原书 toc 自带的坏链）置灰，
     不假装能跳。
   ============================================================ */

/** 缩进上限：再深的层级不再继续右移，否则长标题没地方显示 */
const MAX_INDENT = 36

/**
 * 正文里的锚点表：blockId → 元素。
 * 只认「阅读器渲染出来的块」：
 * · 限定在 article 内——目录自己的按钮也带 data-block-id，全局查会查到自己身上；
 * · 用 data-block-id 而不只认 id——阅读器只给标题写 DOM id，段落没有；
 * · 用属性比对而不是拼选择器——块 id 来自书里的 HTML id，可能带引号或反斜杠。
 * 一次遍历建表：七八千块的长书里逐条 querySelector 会把面板拖慢。
 */
function anchorMap(): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>()
  const root = document.querySelector('article')
  if (!root) return map
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-block-id]'))) {
    const id = el.dataset.blockId
    if (id && !map.has(id)) map.set(id, el)
  }
  return map
}

export function TocPanel() {
  const { activeDocument, state } = useWorkbench()
  const [activeId, setActiveId] = useState<string | null>(null)
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())

  const items = useMemo(() => activeDocument?.outline ?? [], [activeDocument])

  /**
   * 正文里找得到的块：找不到的条目是原书目录的坏链，置灰不点。
   * 面板与正文在同一个提交里渲染，面板自己的 useMemo 会先于宿主子树的 DOM
   * 提交执行（读到空正文），所以这里先按「都可跳」渲染，等布局完成再校正。
   */
  const [reachable, setReachable] = useState<Set<string>>(new Set())
  const blockCount = activeDocument?.blocks.length ?? 0
  useEffect(() => {
    const map = anchorMap()
    setReachable(new Set(items.filter((it) => map.has(it.blockId)).map((it) => it.id)))
  }, [items, blockCount, activeDocument?.id])

  // scroll-spy：正文滚到哪一节，目录就高亮哪一条
  useEffect(() => {
    if (!activeDocument || items.length === 0) return
    const map = anchorMap()
    const anchors = items
      .map((item) => ({ item, el: map.get(item.blockId) }))
      .filter((x): x is { item: (typeof items)[number]; el: HTMLElement } => !!x.el)
    if (anchors.length === 0) return

    const scroller = anchors[0].el.closest<HTMLElement>('[data-reader-viewport]')
    const visible = new Set<Element>()
    let last: string | null = null

    const pick = () => {
      if (scroller?.dataset.mode === 'paged') {
        const bounds = scroller.getBoundingClientRect()
        let current = anchors[0].item.blockId
        for (const { item, el } of anchors) {
          const rect = el.getClientRects()[0]
          if (!rect || rect.left >= bounds.right) break
          current = item.blockId
          if (rect.left >= bounds.left - 1) break
        }
        setActiveId(current)
        return
      }
      const readLine = (scroller?.getBoundingClientRect().top ?? 0) + 8
      let best: { id: string; top: number } | null = null
      for (const el of visible) {
        const top = (el as HTMLElement).getBoundingClientRect().top
        if (!best || top < best.top) best = { id: (el as HTMLElement).id, top }
      }
      // 可见区里没有锚点时（章节很长、或读到最后一行），退回「最后一个已经滚过的锚点」，
      // 否则长篇正文的高亮会在章节中途突然消失
      if (!best) {
        for (const { item, el } of anchors) {
          if (el.getBoundingClientRect().top <= readLine) last = item.blockId
          else break
        }
        if (last) setActiveId(last)
        return
      }
      const hit = items.find((it) => it.blockId === best!.id)
      if (hit) {
        last = hit.blockId
        setActiveId(hit.blockId)
      }
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target)
          else visible.delete(e.target)
        }
        pick()
      },
      { root: scroller ?? null, rootMargin: '0px 0px -60% 0px', threshold: 0 },
    )
    anchors.forEach(({ el }) => io.observe(el))
    scroller?.addEventListener('scroll', pick, { passive: true })
    pick()
    return () => {
      io.disconnect()
      scroller?.removeEventListener('scroll', pick)
    }
  }, [activeDocument, items, state.readingMode])

  // 当前项滚进目录面板视野
  useEffect(() => {
    if (!activeId) return
    const el = [...itemRefs.current.entries()].find(([, node]) => node.dataset.blockId === activeId)?.[1]
    el?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  if (!activeDocument) {
    return <div className={s.empty}>暂无内容</div>
  }

  const go = (blockId: string) => {
    const el = anchorMap().get(blockId)
    if (!el) return
    scrollReaderToElement(el)
    setActiveId(blockId)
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
        {items.map((item) => {
          const missing = reachable.size > 0 && !reachable.has(item.id)
          return (
            <button
              key={item.id}
              ref={(node) => {
                if (node) {
                  node.dataset.blockId = item.blockId
                  itemRefs.current.set(item.id, node)
                } else {
                  itemRefs.current.delete(item.id)
                }
              }}
              className={`${s.item} ${activeId === item.blockId ? s.itemActive : ''} ${missing ? s.itemMissing : ''}`}
              style={{ paddingLeft: `${12 + Math.min((item.level - 1) * 14, MAX_INDENT)}px` }}
              title={item.title}
              aria-current={activeId === item.blockId ? 'location' : undefined}
              disabled={missing}
              onClick={() => go(item.blockId)}
            >
              <span className={s.label}>{item.title}</span>
            </button>
          )
        })}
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

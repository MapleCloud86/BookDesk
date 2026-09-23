import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { useWorkbench } from '@/modules/reading/state'
import { useLibraryActions, useLibrarySelector } from '@/modules/library'
import { resolveContentWidth, WIDTH_STEP } from '@/platform/prefs'
import type { Block, WorkbenchDocument } from '@/platform/contracts'
import type { Annotation } from '@/modules/notes'
import { IconFocus, IconMinus, IconPlus, IconTextSize, IconWidth } from '@/platform/ui/icons'
import s from './ReaderView.module.css'
import { usePagination } from './usePagination'
import { scrollReaderToElement } from './navigation'
import { inlineKey, unitKeys, useTranslation, type TransEntry } from '../translate'

/* ============================================================
   阅读器（正文渲染 + 划词批注）
   论文 / 文章 / 书章共用同一套块渲染器，通过 data-kind
   施加排版差异；阅读器按 kind 插拔注册。
   ============================================================ */

const KIND_LABEL: Record<string, string> = {
  paper: '论文',
  article: '文章',
  book: '书章',
}

function countChars(doc: WorkbenchDocument): number {
  let n = 0
  for (const b of doc.blocks) {
    if (b.type === 'list') n += b.items.join('').length
    else if ('text' in b) n += b.text.length
  }
  return n
}

interface Seg {
  text: string
  ann?: Annotation
}

function buildSegments(text: string, anns: Annotation[]): Seg[] {
  const marks = anns
    .map((a) => {
      const i = text.indexOf(a.quote)
      return i >= 0 ? { start: i, end: i + a.quote.length, a } : null
    })
    .filter((m): m is NonNullable<typeof m> => m !== null)
    .sort((x, y) => x.start - y.start)

  if (marks.length === 0) return [{ text }]
  const out: Seg[] = []
  let cursor = 0
  for (const m of marks) {
    if (m.start < cursor) continue
    if (m.start > cursor) out.push({ text: text.slice(cursor, m.start) })
    out.push({ text: text.slice(m.start, m.end), ann: m.a })
    cursor = m.end
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor) })
  return out
}

const MARK_COLOR: Record<Annotation['color'], string | undefined> = {
  accent: undefined,
  structural: s['mark-structural'],
  gold: s['mark-gold'],
}

/** 没有批注的块共用同一个空数组：`?? []` 每次渲染都会换身份，BlockView 的 memo 就白写了 */
const NO_ANNS: Annotation[] = []

/** 关掉「双语」时用它替掉结果表：译文结果会留着（再打开立刻可见），但一块都不许渲染 */
const NO_TRANS: Map<string, TransEntry> = new Map()

function Highlighted({
  text,
  anns,
  activeId,
  onMarkClick,
}: {
  text: string
  anns: Annotation[]
  activeId: string | null
  onMarkClick: (id: string) => void
}) {
  const segs = buildSegments(text, anns)
  return (
    <>
      {segs.map((seg, i) =>
        seg.ann ? (
          <mark
            key={i}
            data-ann-id={seg.ann.id}
            className={[s.mark, MARK_COLOR[seg.ann.color], seg.ann.id === activeId && s.markActive]
              .filter(Boolean)
              .join(' ')}
            onClick={(e) => {
              e.stopPropagation()
              onMarkClick(seg.ann!.id)
            }}
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  )
}

/* ---------------- 双语译文行 ---------------- */

/**
 * 译文永远渲染在原文**之后**，且不带 data-block-id：
 * 划词批注锚定的是英文原文，选中译文不该生成一条渲染不出来的划线。
 * 待译时给一条同源的扫光占位；端点熔断（placeholder=false）时干脆不画。
 */
function transLine(
  trans: Map<string, TransEntry>,
  placeholder: boolean,
  key: string,
  modifier?: string,
) {
  const entry = trans.get(key)
  if (entry?.state === 'ready' && entry.text) {
    return (
      <span className={modifier ? `${s.trans} ${modifier}` : s.trans} data-translation data-state="ready">
        {entry.text}
      </span>
    )
  }
  if (entry?.state === 'pending' && placeholder) {
    return (
      <span
        className={modifier ? `${s.trans} ${s.transPending} ${modifier}` : `${s.trans} ${s.transPending}`}
        data-translation
        data-state="pending"
        aria-hidden="true"
      />
    )
  }
  return null
}

function BlockViewImpl({
  block,
  anns,
  activeId,
  onMarkClick,
  trans,
  placeholder,
}: {
  block: Block
  anns: Annotation[]
  activeId: string | null
  onMarkClick: (id: string) => void
  /** 键 → 译文条目；键的口径见 translate/engine 的 blockUnits */
  trans: Map<string, TransEntry>
  /** 是否画待译占位 */
  placeholder: boolean
}) {
  const shared = { 'data-block-id': block.id }

  switch (block.type) {
    case 'heading': {
      const Tag = block.level === 1 ? 'h2' : block.level === 2 ? 'h3' : 'h4'
      return (
        <>
          <Tag id={block.id} {...shared} className={s.heading} data-level={block.level}>
            {block.text}
          </Tag>
          {transLine(trans, placeholder, block.id, s.transHead)}
        </>
      )
    }
    case 'paragraph':
      return (
        <>
          <p {...shared} className={s.para}>
            <Highlighted text={block.text} anns={anns} activeId={activeId} onMarkClick={onMarkClick} />
          </p>
          {transLine(trans, placeholder, block.id)}
        </>
      )
    case 'quote':
      return (
        <blockquote {...shared} className={s.quote}>
          <p>
            <Highlighted text={block.text} anns={anns} activeId={activeId} onMarkClick={onMarkClick} />
          </p>
          {transLine(trans, placeholder, block.id)}
          {block.cite && <cite>{block.cite}</cite>}
        </blockquote>
      )
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul'
      return (
        <Tag {...shared} className={s.list}>
          {block.items.map((it, i) => (
            <li key={i}>
              <Highlighted text={it} anns={anns} activeId={activeId} onMarkClick={onMarkClick} />
              {transLine(trans, placeholder, inlineKey(block.id, i), s.transItem)}
            </li>
          ))}
        </Tag>
      )
    }
    case 'figure':
      return (
        <figure {...shared} className={s.figure} style={{ '--fig-hue': block.hue } as CSSProperties}>
          {block.image ? (
            <img className={s.figureImg} src={block.image} alt={block.caption || ''} />
          ) : (
            <div className={s.figureGlyph}>{block.glyph ?? '图'}</div>
          )}
          <figcaption>
            {block.caption}
            {transLine(trans, placeholder, inlineKey(block.id, 0), s.transItem)}
          </figcaption>
        </figure>
      )
    default:
      return null
  }
}

/**
 * 一本书几百个块，每批译文到达都会换掉 trans 表的身份：
 * 比较器只认「这块自己的键」，否则整篇正文会跟着重渲染。
 */
const BlockView = memo(
  BlockViewImpl,
  (prev, next) => {
    if (prev.block !== next.block) return false
    if (prev.anns !== next.anns || prev.activeId !== next.activeId) return false
    // 回调也要比：今天它是稳定的 useCallback，但哪天有人给它加了依赖，
    // 漏比就会让每个被 memo 的块一直握着旧闭包（划线点了没反应，且没有任何测试拦得住）
    if (prev.onMarkClick !== next.onMarkClick) return false
    if (prev.placeholder !== next.placeholder) return false
    if (prev.trans === next.trans) return true
    for (const key of unitKeys(prev.block)) {
      if (prev.trans.get(key) !== next.trans.get(key)) return false
    }
    return true
  },
)

/* ---------------- 划词浮动工具条 ---------------- */

interface Sel {
  text: string
  blockId: string
  x: number
  y: number
}

export function ReaderView({ document }: { document: WorkbenchDocument }) {
  const { state, dispatch } = useWorkbench()
  const { dispatch: libDispatch } = useLibraryActions()
  // 只订阅本书的批注切片：书库其它变化（选中、查询）不再牵动正文
  const allAnns = useLibrarySelector((s) => s.annotations)
  const anns = useMemo(
    () => allAnns.filter((a) => a.documentId === document.id),
    [allAnns, document.id],
  )
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [sel, setSel] = useState<Sel | null>(null)

  // lib.annotationsFor 每次返回新数组：用 ref 让下面的定位 effect 只认 annotationJump
  const annsRef = useRef(anns)
  annsRef.current = anns

  const annsByBlock = useMemo(() => {
    const m = new Map<string, Annotation[]>()
    for (const a of anns) {
      const list = m.get(a.blockId) ?? []
      list.push(a)
      m.set(a.blockId, list)
    }
    return m
  }, [anns])

  const fontScale = state.fontScale
  const chars = useMemo(() => countChars(document), [document])

  // 从批注面板点条目：滚动到正文里的那条批注并闪烁。
  // 依赖 annotationJump（{id, n}）而不是 activeAnnotationId —— 这样连点同一条也会重新定位。
  useEffect(() => {
    const jump = state.annotationJump
    if (!jump) return
    const root = scrollRef.current
    if (!root) return
    // 首选命中的划线；正文改了导致划线渲染不出来时，退回到它所在的段落
    const blockId = annsRef.current.find((a) => a.id === jump.id)?.blockId
    const el =
      root.querySelector<HTMLElement>(`[data-ann-id="${jump.id}"]`) ??
      (blockId ? root.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`) : null)
    if (!el) return
    scrollReaderToElement(el)
    el.classList.add(s.flash)
    const t = setTimeout(() => el.classList.remove(s.flash), 1400)
    return () => clearTimeout(t)
  }, [state.annotationJump, s.flash])

  const onMarkClick = useCallback(
    (id: string) => dispatch({ type: 'set-active-annotation', id }),
    [dispatch],
  )

  const handleMouseUp = useCallback(() => {
    const wsel = window.getSelection()
    if (!wsel || wsel.isCollapsed) {
      setSel(null)
      return
    }
    const text = wsel.toString().trim()
    if (!text) {
      setSel(null)
      return
    }
    const range = wsel.getRangeAt(0)
    const node = range.commonAncestorContainer
    const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
    // 译文只读：批注锚定英文原文，选中译文生成的划线永远匹配不到原文，直接不给工具条
    if (el?.closest('[data-translation]')) {
      setSel(null)
      return
    }
    const blockEl = el?.closest<HTMLElement>('[data-block-id]')
    const rootEl = rootRef.current
    if (!blockEl || !rootEl || !rootEl.contains(blockEl)) {
      setSel(null)
      return
    }
    const rect = range.getBoundingClientRect()
    const rootRect = rootEl.getBoundingClientRect()
    setSel({
      text,
      blockId: blockEl.dataset.blockId ?? '',
      x: Math.max(8, Math.min(rect.left - rootRect.left, rootRect.width - 232)),
      y: rect.bottom - rootRect.top + 8,
    })
  }, [])

  const addAnnotation = useCallback(
    (color: Annotation['color'], withNote: boolean) => {
      if (!sel) return
      const id = `ann-${Date.now()}`
      // 批注写入书库（持久化，Agent 与笔记页共用）
      libDispatch({
        type: 'add-annotation',
        annotation: {
          id,
          documentId: document.id,
          blockId: sel.blockId,
          quote: sel.text,
          note: '',
          color,
          createdAt: Date.now(),
        },
      })
      dispatch({ type: 'set-active-annotation', id })
      if (withNote) dispatch({ type: 'set-active-panel', id: 'notes' })
      window.getSelection()?.removeAllRanges()
      setSel(null)
    },
    [sel, dispatch, document.id, libDispatch],
  )

  const focusMode = !state.leftOpen && !state.rightOpen

  const width = state.readerWidth
  const [dragging, setDragging] = useState(false)
  /** 阅读列（滚动容器）宽度：与 DSH 的 columnWidth 同义 */
  const [columnW, setColumnW] = useState(0)

  useEffect(() => {
    const sc = scrollRef.current
    const root = rootRef.current
    if (!sc) return
    const measure = () => setColumnW(Math.round(root?.clientWidth ?? sc.clientWidth))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(sc)
    if (root) ro.observe(root)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  /** 实际渲染的正文宽度：有偏好按其解算，无偏好按容器自适应（DSH 语义） */
  const contentWidth = resolveContentWidth(columnW, width)
  const paged = state.readingMode === 'paged'
  const { page, pages, onScroll, goToPage, realign } = usePagination({
    viewportRef: scrollRef,
    mode: state.readingMode,
    documentId: document.id,
    progress: document.progress ?? 0,
    fontScale,
    width: contentWidth,
    onProgress: (progress) => dispatch({ type: 'set-document-progress', id: document.id, progress }),
  })
  // 双语对照：只在开关打开时观察可见块；译文入场后 realign 把位置拉回来
  const translation = useTranslation({
    enabled: state.bilingual,
    documentId: document.id,
    blocks: document.blocks,
    viewportRef: scrollRef,
    onCommit: realign,
  })
  // 与 DSH 一致的拖拽模型：pointer capture + rAF 节流 + 相对拖拽起点 dx
  const dragRef = useRef<{
    origin: number
    latest: number
    base: number
    side: 'left' | 'right'
    raf: number | null
  } | null>(null)

  /** DSH outwardWidth()：以拖拽起点为基准，向外为正，居中列宽变化 2× */
  const outwardWidth = () => {
    const d = dragRef.current
    if (!d) return width
    const dx = d.latest - d.origin
    const outward = d.side === 'right' ? dx : -dx
    return resolveContentWidth(columnW, d.base + outward * 2)
  }

  const commitDrag = () => {
    if (!dragRef.current) return
    dispatch({ type: 'set-reader-width', width: outwardWidth() })
  }

  const onHandleDown = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    e.preventDefault() // 与 DSH 相同
    el.setPointerCapture(e.pointerId)
    dragRef.current = {
      origin: e.clientX,
      latest: e.clientX,
      base: contentWidth,
      side: (el.dataset.side as 'left' | 'right') ?? 'right',
      raf: null,
    }
    setDragging(true)
    window.document.body.style.cursor = 'col-resize'
    window.document.body.style.userSelect = 'none'
  }

  const onHandleMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    // 无论是否在拖拽：把指针 Y 写进 CSS 变量，让指示长条跟随鼠标上下滑动
    const box = el.getBoundingClientRect()
    el.style.setProperty('--pointer-y', `${e.clientY - box.top}px`)
    const d = dragRef.current
    if (!d || !el.hasPointerCapture(e.pointerId)) return
    d.latest = e.clientX
    if (d.raf === null) {
      d.raf = requestAnimationFrame(() => {
        const cur = dragRef.current
        if (!cur) return
        cur.raf = null
        commitDrag()
      })
    }
  }

  const onHandleUp = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget
    const d = dragRef.current
    if (!d) return
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    if (d.raf !== null) {
      cancelAnimationFrame(d.raf)
      d.raf = null
    }
    if (d.latest !== d.origin) commitDrag()
    dragRef.current = null
    setDragging(false)
    window.document.body.style.cursor = ''
    window.document.body.style.userSelect = ''
  }

  // 复位 = 回到自适应（清空偏好）
  const resetWidth = () => dispatch({ type: 'set-reader-width', width: null })

  return (
    <div className={s.root} ref={rootRef} style={{ '--reader-content-width': `${contentWidth}px` } as CSSProperties}>
      <div className={s.toolbar}>
        <select
          className={s.modeSelect}
          aria-label="阅读模式"
          value={state.readingMode}
          onChange={(event) => {
            setSel(null)
            dispatch({ type: 'set-reading-mode', mode: event.target.value === 'scroll' ? 'scroll' : 'paged' })
          }}
        >
          <option value="paged">横向翻页</option>
          <option value="scroll">纵向滚动</option>
        </select>
        <span className={s.toolbarLeft}>
          <IconTextSize size={15} />
          <button
            className={s.toolBtn}
            onClick={() =>
              dispatch({ type: 'set-font-scale', scale: Math.max(0.8, fontScale - 0.1) })
            }
            aria-label="缩小字号"
          >
            <IconMinus size={14} />
          </button>
          <span className={s.scale}>{fontScale.toFixed(1)}×</span>
          <button
            className={s.toolBtn}
            onClick={() =>
              dispatch({ type: 'set-font-scale', scale: Math.min(1.5, fontScale + 0.1) })
            }
            aria-label="放大字号"
          >
            <IconPlus size={14} />
          </button>
        </span>
        <span className={s.toolbarLeft} title="正文宽度（也可拖拽正文两侧边缘）">
          <IconWidth size={15} />
          <button
            className={s.toolBtn}
            onClick={() =>
              dispatch({
                type: 'set-reader-width',
                width: resolveContentWidth(columnW, contentWidth - WIDTH_STEP),
              })
            }
            aria-label="收窄正文"
          >
            <IconMinus size={14} />
          </button>
          <button
            className={s.scale}
            onClick={resetWidth}
            title="点击复位默认宽度"
            style={{ cursor: 'pointer' }}
          >
            {contentWidth}
          </button>
          <button
            className={s.toolBtn}
            onClick={() =>
              dispatch({
                type: 'set-reader-width',
                width: resolveContentWidth(columnW, contentWidth + WIDTH_STEP),
              })
            }
            aria-label="加宽正文"
          >
            <IconPlus size={14} />
          </button>
        </span>

        <span className={s.toolbarLeft}>
          <button
            className={`${s.bilingualBtn} ${state.bilingual ? s.bilingualOn : ''}`}
            aria-pressed={state.bilingual}
            title="英译中双语对照：可见的英文段落会发送到 Google 翻译，译文缓存在本机，中文段落不送"
            onClick={() => {
              setSel(null)
              dispatch({ type: 'set-bilingual', on: !state.bilingual })
            }}
          >
            双语
          </button>
          {state.bilingual && translation.state === 'running' && (
            <span className={s.transStatus}>
              <span className={s.pendingDot} />
              译 {translation.done}
            </span>
          )}
          {state.bilingual && (translation.state === 'unavailable' || translation.failed > 0) && (
            <button className={s.transRetry} onClick={translation.retry}>
              {translation.state === 'unavailable' ? '译文不可用 · 重试' : `${translation.failed} 段未译 · 重试`}
            </button>
          )}
        </span>

        <button
          className={`${s.focusBtn} ${focusMode ? s.focusOn : ''}`}
          onClick={() => {
            if (focusMode) {
              dispatch({ type: 'toggle-left', open: true })
              dispatch({ type: 'toggle-right', open: true })
            } else {
              dispatch({ type: 'toggle-left', open: false })
              dispatch({ type: 'toggle-right', open: false })
            }
          }}
        >
          <IconFocus size={15} />
          {focusMode ? '退出专注' : '专注阅读'}
        </button>
      </div>

      <div
        className={`${s.scroll} ${paged ? s.paged : ''}`}
        ref={scrollRef}
        onScroll={onScroll}
        data-reader-viewport
        data-mode={state.readingMode}
        data-page={page}
        data-pages={pages}
        tabIndex={0}
        aria-label="阅读正文"
      >
        <div
          className={s.docWrap}
          data-dragging={dragging || undefined}
          style={{ maxWidth: `${contentWidth}px` }}
        >
        <article
          className={s.doc}
          data-kind={document.kind}
          onMouseUp={handleMouseUp}
          style={{ fontSize: `${(1.075 * fontScale).toFixed(3)}rem` }}
        >
          <header className={s.docHead}>
            <div className={s.kicker}>
              <span className={s.kindBadge}>{KIND_LABEL[document.kind] ?? document.kind}</span>
              {document.source && <span className={s.source}>{document.source}</span>}
            </div>
            <h1 className={s.title}>{document.title}</h1>
            {document.subtitle && <p className={s.subtitle}>{document.subtitle}</p>}
            <div className={s.meta}>
              {document.authors && document.authors.length > 0 && (
                <span className={s.authors}>{document.authors.join(' · ')}</span>
              )}
              <span className={s.metaSep}>·</span>
              <span>{document.readingTime} 分钟</span>
              <span className={s.metaSep}>·</span>
              <span>{chars} 字</span>
            </div>
            {document.tags.length > 0 && (
              <div className={s.tags}>
                {document.tags.map((t) => (
                  <span key={t} className={s.tag}>
                    {t}
                  </span>
                ))}
              </div>
            )}
          </header>

          <div className={s.rule} />

          {document.blocks.map((b) => (
            <BlockView
              key={b.id}
              block={b}
              anns={annsByBlock.get(b.id) ?? NO_ANNS}
              activeId={state.activeAnnotationId}
              onMarkClick={onMarkClick}
              trans={state.bilingual ? translation.entries : NO_TRANS}
              placeholder={translation.state !== 'unavailable'}
            />
          ))}

          <footer className={s.docFoot}>
            <span className={s.endMark}>终</span>
            <span>—— 全文完 ——</span>
          </footer>
        </article>
        </div>
      </div>

      {paged && (
        <nav className={s.pagination} aria-label="翻页">
          <button className={s.pageButton} disabled={page === 0} onClick={() => goToPage(page - 1)}>上一页</button>
          <span className={s.pageNumber} aria-live="polite">第 {page + 1} / {pages} 页</span>
          <button className={s.pageButton} disabled={page >= pages - 1} onClick={() => goToPage(page + 1)}>下一页</button>
        </nav>
      )}

      {(['left', 'right'] as const).map((side) => (
        <span
          key={side}
          className={s.handle}
          data-side={side}
          data-dragging={dragging || undefined}
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整正文宽度"
          title="拖拽调整正文宽度"
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
        />
      ))}

      {sel && (
        <div className={s.floatBar} style={{ left: sel.x, top: sel.y }}>
          <button
            className={s.dot}
            style={{ background: 'var(--accent)' }}
            title="朱批划线"
            onClick={() => addAnnotation('accent', false)}
          />
          <button
            className={s.dot}
            style={{ background: 'var(--gold)' }}
            title="金色划线"
            onClick={() => addAnnotation('gold', false)}
          />
          <button
            className={s.dot}
            style={{ background: 'var(--structural)' }}
            title="结构蓝划线"
            onClick={() => addAnnotation('structural', false)}
          />
          <span className={s.floatSep} />
          <button className={s.noteBtn} onClick={() => addAnnotation('accent', true)}>
            写批注
          </button>
        </div>
      )}
    </div>
  )
}

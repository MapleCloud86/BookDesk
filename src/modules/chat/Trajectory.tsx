import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Search } from 'lucide-react'
import type { SessionEvent } from '@/modules/chat/session/types'
import { cn } from '@/platform/utils'
import s from './trajectory.module.css'

/* ============================================================
   轨迹视图 —— 时间轴模型与交互对齐 DSH（dsh-client-ui-trajectory）
   · 四种投影：sequence（等宽序号，默认）/ duration / actual / time
   · 三条泳道：输入 / 模型 / 工具（laneFor：工具/建议→2 · 助手→1 · 其它→0）
   · 视口层：span 永远按全量百分比定位，由 domain-left/width 承载缩放平移
   · 拖选区间、滚轮以光标为锚点缩放、右键拖拽平移、Esc/右键点按复位
   · 台账：30px 行 · sticky 表头 · 回合导轨与分隔线 · 类别标签 · 检查器
   ============================================================ */

const TOOLTIP_DELAY_MS = 500
/** 序号模式下最小缩放窗口（DSH: MINIMUM_ZOOM_OPERATIONS） */
const MINIMUM_ZOOM_UNITS = 4
/** 时间模式下最小缩放窗口（DSH: 20ms） */
const MINIMUM_ZOOM_MS = 20

type SpanKind = 'user' | 'assistant' | 'tool' | 'proposal' | 'error' | 'system'

/** DSH 的投影模式 */
type TimelineMode = 'sequence' | 'duration' | 'actual' | 'time'

interface Rec {
  id: string
  seq: number
  ts: number
  type: string
  label: string
  span: SpanKind
  content: string
  turn: number
  step?: number
  isTool: boolean
  error: boolean
  durationMs?: number
  /** 记录自身的开始时间与时长（对齐 DSH 的 startedAt / timeSeconds） */
  startedAt: number
  ownDurationMs: number
  /** 助手记录的首字与解码耗时（有流式后才有真值） */
  ttftMs?: number
  decodingMs?: number
  payload: Record<string, unknown>
  detail?: string
}

/** 时间轴 span（对齐 DSH 的 model.spans） */
interface TSpan {
  index: number
  start: number
  end: number
  kind: SpanKind
  lane: number
  isError: boolean
}

interface TimelineModel {
  start: number
  end: number
  spans: TSpan[]
  turnBoundaries: { turn: number; time: number }[]
}

const CAT_NAME: Record<SpanKind, string> = {
  user: '用户',
  assistant: '助手',
  tool: '工具',
  proposal: '建议',
  error: '错误',
  system: '系统',
}

const EVENT_LABEL: Record<string, string> = {
  'user.message': '用户消息',
  'assistant.message': '助手回复',
  'tool.call': '工具调用',
  'tool.result': '工具结果',
  'proposal.create': '动作建议',
  'proposal.resolve': '确认结果',
  'batch.applied': '自动应用',
  'batch.undone': '撤销',
  error: '错误',
}

/** 泳道：输入(0) / 模型(1) / 工具(2) —— 与 DSH 的 laneFor 一致 */
function laneFor(kind: SpanKind): number {
  if (kind === 'tool' || kind === 'proposal') return 2
  if (kind === 'assistant') return 1
  return 0
}

function spanKind(type: string): SpanKind {
  if (type === 'user.message') return 'user'
  if (type.startsWith('assistant')) return 'assistant'
  if (type.startsWith('tool')) return 'tool'
  if (type.startsWith('proposal') || type.startsWith('batch')) return 'proposal'
  if (type === 'error') return 'error'
  return 'system'
}

function shortTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function clockMs(ts: number): string {
  const d = new Date(ts)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

function fmtDuration(ms?: number): string {
  if (ms == null) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`
}

function clampFraction(v: number): number {
  return Math.min(1, Math.max(0, v))
}

/* ---------------- 事件 → 记录 ---------------- */

function buildRecords(events: SessionEvent[]): Rec[] {
  const recs: Rec[] = []
  let turn = 0
  for (const ev of events) {
    if (ev.type === 'user.message') turn += 1
    const p = ev.payload ?? {}
    const clip = (v: unknown, n = 160) => String(v ?? '').replace(/\s+/g, ' ').slice(0, n)

    let content = ''
    let detail: string | undefined
    switch (ev.type) {
      case 'user.message':
        content = clip(p.text)
        break
      case 'assistant.message':
        content = clip(p.text)
        break
      case 'tool.call':
        content = `${String(p.name ?? '')} ${clip(JSON.stringify(p.args ?? {}), 120)}`
        break
      case 'tool.result':
        content = `${String(p.name ?? '')} · ${clip(p.summary, 140)}`
        detail = p.content ? String(p.content) : undefined
        break
      case 'proposal.create':
        content = `${clip(p.kind, 24)}｜${clip(p.title, 80)}`
        break
      case 'proposal.resolve':
        content = `${clip(p.status, 16)}｜${clip(p.summary, 100)}`
        break
      case 'batch.applied':
        content =
          (p.items as { summary?: string }[] | undefined)?.map((i) => i.summary).join('；') ?? ''
        break
      case 'batch.undone':
        content = `已撤销 ${String(p.count ?? 0)} 项`
        break
      case 'error':
        content = clip(p.message, 200)
        break
      default:
        content = clip(JSON.stringify(p))
    }

    const startedAt = typeof p.startedAt === 'number' ? p.startedAt : ev.ts
    const ownDurationMs = typeof p.durationMs === 'number' && p.durationMs > 0 ? p.durationMs : 0

    recs.push({
      id: ev.id,
      seq: ev.seq,
      ts: ev.ts,
      type: ev.type,
      label: EVENT_LABEL[ev.type] ?? ev.type,
      span: spanKind(ev.type),
      content,
      turn: Math.max(1, turn),
      step: typeof p.step === 'number' ? p.step : undefined,
      isTool: ev.type === 'tool.call' || ev.type === 'tool.result',
      error: ev.type === 'error' || (ev.type === 'tool.result' && p.ok === false),
      startedAt,
      ownDurationMs,
      ttftMs: typeof p.ttftMs === 'number' ? p.ttftMs : undefined,
      decodingMs: typeof p.decodingMs === 'number' ? p.decodingMs : undefined,
      payload: p,
      detail,
    })
  }
  for (let i = 0; i < recs.length; i++) {
    const next = recs[i + 1]
    recs[i].durationMs = next ? Math.max(0, next.ts - recs[i].ts) : undefined
  }
  return recs
}

/* ---------------- 时间轴模型（对齐 DSH deriveTrajectoryTimeline） ---------------- */

/** DSH 的 cellRange：有开始时间才投影，时长缺省为 0 */
function cellRange(r: Rec): { start: number; end: number } | null {
  if (!Number.isFinite(r.startedAt)) return null
  return { start: r.startedAt, end: r.startedAt + r.ownDurationMs }
}

function deriveTimeline(recs: Rec[], mode: TimelineMode): TimelineModel | null {
  if (mode === 'sequence') {
    // 等宽序号轴：每条记录占一格，回合边界也是序号（DSH 默认投影）
    const spans: TSpan[] = recs.map((r, i) => ({
      index: i,
      start: i,
      end: i + 1,
      kind: r.span,
      lane: laneFor(r.span),
      isError: r.error,
    }))
    if (spans.length === 0) return null
    const turnBoundaries: { turn: number; time: number }[] = []
    let lastTurn = -1
    recs.forEach((r, i) => {
      if (r.turn !== lastTurn) {
        turnBoundaries.push({ turn: r.turn, time: i })
        lastTurn = r.turn
      }
    })
    return { start: 0, end: spans.length, spans, turnBoundaries }
  }

  const actualDuration = mode === 'duration' || mode === 'actual'
  const compressIdle = mode === 'duration'

  const rawSpans = recs.flatMap((r, i) => {
    const range = cellRange(r)
    if (!range) return []
    return [{ ...range, index: i, kind: r.span, lane: laneFor(r.span), isError: r.error }]
  })
  if (rawSpans.length === 0) return null

  // 压缩空闲：把记录之间的空档累计扣除（DSH compressIdle）
  const removedIdleBySpan = new Map<(typeof rawSpans)[number], number>()
  let removedIdle = 0
  let coveredUntil: number | null = null
  for (const span of [...rawSpans].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (compressIdle && coveredUntil !== null && span.start > coveredUntil) {
      removedIdle += span.start - coveredUntil
    }
    removedIdleBySpan.set(span, removedIdle)
    coveredUntil = coveredUntil === null ? span.end : Math.max(coveredUntil, span.end)
  }

  const spans: TSpan[] = rawSpans.map((span) => {
    const offset = removedIdleBySpan.get(span) ?? 0
    return {
      index: span.index,
      kind: span.kind,
      lane: span.lane,
      isError: span.isError,
      start: span.start - offset,
      end: (actualDuration ? span.end : span.start) - offset,
    }
  })

  const turnBoundaries: { turn: number; time: number }[] = []
  let lastTurn = -1
  for (const span of spans) {
    const rec = recs[span.index]
    if (rec.turn !== lastTurn) {
      turnBoundaries.push({ turn: rec.turn, time: span.start })
      lastTurn = rec.turn
    }
  }

  return {
    start: Math.min(...spans.map((x) => x.start)),
    end: Math.max(...spans.map((x) => x.end)),
    spans,
    turnBoundaries,
  }
}

/* ---------------- 时间轴 ---------------- */

function Timeline({
  recs,
  mode,
  matchedIds,
  selectedId,
  onSelect,
}: {
  recs: Rec[]
  mode: TimelineMode
  matchedIds: Set<string> | null
  selectedId: string | null
  onSelect: (id: string | null) => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<{ start: number; end: number } | null>(null)
  const [animate, setAnimate] = useState(false)
  const [drag, setDrag] = useState<{ x0: number; x1: number } | null>(null)
  const [range, setRange] = useState<{ start: number; end: number } | null>(null)
  const [hover, setHover] = useState<{ fraction: number; index: number } | null>(null)
  const [tip, setTip] = useState(false)
  const [panning, setPanning] = useState(false)
  const tipTimer = useRef<number | undefined>(undefined)
  const panRef = useRef<{ x: number; start: number; end: number; moved: boolean } | null>(null)
  const panningRef = useRef(false)
  const dragRef = useRef<{ x0: number; x1: number } | null>(null)

  const model = useMemo(() => deriveTimeline(recs, mode), [recs, mode])

  // 模型换代时丢弃越界视口（DSH 同）
  useEffect(() => {
    if (!model) return
    setAnimate(false)
    setViewport((cur) => (cur !== null && (cur.end < model.start || cur.start > model.end) ? null : cur))
  }, [model])

  const fullDuration = Math.max(1, (model?.end ?? 0) - (model?.start ?? 0))
  const viewportDuration = Math.min(
    fullDuration,
    Math.max(1, (viewport?.end ?? 0) - (viewport?.start ?? 0)),
  )
  const domainDuration = viewport === null ? fullDuration : viewportDuration
  const domainStart =
    model === null || viewport === null
      ? (model?.start ?? 0)
      : Math.min(Math.max(viewport.start, model.start), model.end - viewportDuration)

  // 选中记录时把视口平移到它（DSH 的 animateViewport 行为）
  useEffect(() => {
    if (!model || !selectedId) return
    const idx = recs.findIndex((r) => r.id === selectedId)
    const span = model.spans.find((sp) => sp.index === idx)
    if (!span) return
    setAnimate(true)
    setViewport((cur) => {
      if (cur === null) return cur
      if (span.end > cur.start && span.start < cur.end) return cur
      const duration = Math.max(1, cur.end - cur.start)
      const desiredStart = span.end <= cur.start ? span.start : span.end - duration
      const nextStart = Math.min(
        Math.max(desiredStart, model.start),
        Math.max(model.start, model.end - duration),
      )
      if (nextStart === cur.start) return cur
      return { start: nextStart, end: nextStart + duration }
    })
  }, [model, selectedId, recs])

  const pctOf = (t: number) => ((t - (model?.start ?? 0)) / fullDuration) * 100
  const domainStyle = model
    ? ({
        ['--trajectory-domain-left' as string]: `${(-(domainStart - model.start) / domainDuration) * 100}%`,
        ['--trajectory-domain-width' as string]: `${(fullDuration / domainDuration) * 100}%`,
      } as React.CSSProperties)
    : undefined

  /** 选区在视口内的分数（DSH rangeFraction） */
  const rangeFraction = (r: { start: number; end: number } | null, duration: number) => {
    if (!r || !model || duration <= 0) return null
    const clamp = (v: number) => Math.min(model.end, Math.max(model.start, v))
    const a = Math.min(clamp(r.start), clamp(r.end))
    const b = Math.max(clamp(r.start), clamp(r.end))
    return { start: (a - domainStart) / domainDuration, end: (b - domainStart) / domainDuration }
  }
  const dragRange = drag ? rangeDraft(drag, trackRef.current, domainStart, domainDuration) : null
  const activeRange = dragRange ?? range
  const committed = rangeFraction(activeRange, activeRange ? 1 : 0)

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const el = trackRef.current
    if (!el || !model) return
    setAnimate(false)
    const rect = el.getBoundingClientRect()
    const anchor = clampFraction((e.clientX - rect.left) / Math.max(1, rect.width))
    const minDur = Math.min(mode === 'sequence' ? MINIMUM_ZOOM_UNITS : MINIMUM_ZOOM_MS, fullDuration)
    const nextDuration = Math.min(
      fullDuration,
      Math.max(minDur, domainDuration * Math.exp(e.deltaY * 0.0015)),
    )
    if (nextDuration >= fullDuration * 0.999) {
      setViewport(null)
      return
    }
    const anchorTime = domainStart + anchor * domainDuration
    const nextStart = Math.min(
      Math.max(anchorTime - anchor * nextDuration, model.start),
      model.end - nextDuration,
    )
    setViewport({ start: nextStart, end: nextStart + nextDuration })
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const el = trackRef.current
    if (!el || !model) return
    el.setPointerCapture(e.pointerId)
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    if (e.button === 2) {
      if (viewport) {
        // 右键拖拽平移
        panningRef.current = true
        setPanning(true)
        panRef.current = { x, start: viewport.start, end: viewport.end, moved: false }
      }
      return
    }
    if (e.button !== 0) return
    dragRef.current = { x0: x, x1: x }
    setDrag(dragRef.current)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const el = trackRef.current
    if (!el || !model) return
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left

    if (panningRef.current && panRef.current) {
      const dx = x - panRef.current.x
      if (Math.abs(dx) > 3) panRef.current.moved = true
      const delta = (dx / Math.max(1, rect.width)) * domainDuration
      const duration = panRef.current.end - panRef.current.start
      const nextStart = Math.min(Math.max(panRef.current.start - delta, model.start), model.end - duration)
      setViewport({ start: nextStart, end: nextStart + duration })
      return
    }

    if (dragRef.current) {
      dragRef.current = { ...dragRef.current, x1: x }
      setDrag(dragRef.current)
    }

    const fraction = clampFraction(x / Math.max(1, rect.width))
    const value = domainStart + fraction * domainDuration
    let nearest = -1
    let best = Infinity
    model.spans.forEach((sp) => {
      const mid = (sp.start + sp.end) / 2
      const d = Math.abs(mid - value)
      if (d < best) {
        best = d
        nearest = sp.index
      }
    })
    if (nearest >= 0) {
      setHover({ fraction, index: nearest })
      window.clearTimeout(tipTimer.current)
      setTip(false)
      tipTimer.current = window.setTimeout(() => setTip(true), TOOLTIP_DELAY_MS)
    }
  }

  const onPointerUp = () => {
    const el = trackRef.current
    if (!el) return
    if (panningRef.current) {
      panningRef.current = false
      setPanning(false)
      const panned = panRef.current?.moved === true
      panRef.current = null
      // 右键点按（未拖动）→ 复位缩放与选区（DSH 同）
      if (!panned) clearAll()
      return
    }
    const current = dragRef.current
    if (!current) return
    const draft = rangeDraft(current, el, domainStart, domainDuration)
    dragRef.current = null
    setDrag(null)
    if (Math.abs(current.x1 - current.x0) < 4) {
      // 像素级阈值：与 DSH 一致（b - a < 4px 视为点按）
      // 点按：聚焦离点击处最近的记录（DSH 的 click-sized focus）
      if (model && draft) {
        const value = (draft.start + draft.end) / 2
        let nearest = -1
        let best = Infinity
        model.spans.forEach((sp) => {
          const d = Math.abs((sp.start + sp.end) / 2 - value)
          if (d < best) {
            best = d
            nearest = sp.index
          }
        })
        if (nearest >= 0) onSelect(recs[nearest].id === selectedId ? null : recs[nearest].id)
      }
      setRange(null)
      return
    }
    setRange(draft)
  }

  const clearAll = () => {
    setRange(null)
    setViewport(null)
    setAnimate(false)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearAll()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 滚轮：DSH 用非 passive 原生监听（React 的 onWheel 无法 preventDefault）
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {})
  wheelRef.current = onWheel
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const handler = (e: WheelEvent) => wheelRef.current(e)
    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }, [])

  const hoveredRec = hover && hover.index >= 0 ? recs[hover.index] : null

  return (
    <div
      ref={rootRef}
      className={s.timeline}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className={s.plot}>
        <div className={s.labels} aria-hidden>
          <span>输入</span>
          <span>模型</span>
          <span>工具</span>
        </div>
        <div
          ref={trackRef}
          className={s.track}
          data-panning={panning || undefined}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => {
            setHover(null)
            setTip(false)
            window.clearTimeout(tipTimer.current)
          }}
          title="左键拖选时间区间 · 滚轮缩放 · 右键拖拽平移 · 右键点按 / Esc 复位"
        >
          {!model && <span className={s.emptyTrack}>没有可投影的记录</span>}

          {/* 回合边界 */}
          <div className={s.turnBoundaries} data-animate-viewport={animate} style={domainStyle}>
            {model?.turnBoundaries.map((b) => (
              <span
                key={b.turn}
                className={s.boundary}
                style={{ ['--trajectory-turn-left' as string]: `${pctOf(b.time)}%` }}
              />
            ))}
          </div>

          {/* 选区（视口坐标）+ 两侧蒙层 */}
          {committed && (
            <>
              <span
                className={s.selection}
                style={{
                  ['--trajectory-selection-left' as string]: `${committed.start * 100}%`,
                  ['--trajectory-selection-width' as string]: `${Math.max(
                    0,
                    (committed.end - committed.start) * 100,
                  )}%`,
                }}
              />
              <span
                className={s.selectionEdges}
                style={{
                  ['--trajectory-selection-left' as string]: `${committed.start * 100}%`,
                  ['--trajectory-selection-width' as string]: `${Math.max(
                    0,
                    (committed.end - committed.start) * 100,
                  )}%`,
                }}
              />
            </>
          )}

          {/* span 层：按全量百分比定位，由 domain 投影完成缩放平移 */}
          <div className={s.lanes} data-animate-viewport={animate} style={domainStyle}>
            {model?.spans.map((sp) => {
              const rec = recs[sp.index]
              const left = pctOf(sp.start)
              const widthPercent = ((sp.end - sp.start) / fullDuration) * 100
              const ttftFraction =
                rec.ttftMs !== undefined &&
                rec.decodingMs !== undefined &&
                rec.ttftMs + rec.decodingMs > 0
                  ? rec.ttftMs / (rec.ttftMs + rec.decodingMs)
                  : null
              const inRange =
                activeRange === null
                  ? undefined
                  : sp.start <= activeRange.end && sp.end >= activeRange.start
              return (
                <span
                  key={rec.id}
                  className={s.span}
                  data-span={sp.kind}
                  data-error={sp.isError || undefined}
                  data-equal-duration={mode === 'time' || undefined}
                  data-current={rec.id === selectedId || undefined}
                  data-hovered={hover?.index === sp.index || undefined}
                  data-search-match={
                    matchedIds === null ? undefined : matchedIds.has(rec.id) ? 'true' : 'false'
                  }
                  data-selected={inRange === undefined ? undefined : inRange ? 'true' : 'false'}
                  data-assistant-timing={ttftFraction === null ? undefined : 'true'}
                  style={{
                    ['--trajectory-span-left' as string]: `${left}%`,
                    ['--trajectory-span-width' as string]: `${widthPercent}%`,
                    ['--trajectory-span-gap' as string]: `min(${widthPercent * 0.08}%, 1px)`,
                    ['--trajectory-span-lane' as string]: sp.lane,
                    ...(ttftFraction === null
                      ? {}
                      : { ['--trajectory-assistant-ttft' as string]: `${ttftFraction * 100}%` }),
                  }}
                  onClick={() => onSelect(rec.id === selectedId ? null : rec.id)}
                />
              )
            })}
          </div>

          {/* hover 竖线：2px 品牌色（DSH） */}
          {hover && !drag && (
            <span
              className={s.hoverLine}
              style={{ ['--trajectory-hover-left' as string]: `${hover.fraction * 100}%` }}
            />
          )}

          {/* 提示：类别 / 起止 / 总时长 · TTFT+解码 */}
          {hoveredRec && tip && (
            <span className={s.tip} data-show="true" style={{ left: `${Math.min(66, hover!.fraction * 100)}%` }}>
              <b>{CAT_NAME[hoveredRec.span]}</b>
              <span>
                {clockMs(hoveredRec.startedAt)} → {clockMs(hoveredRec.startedAt + hoveredRec.ownDurationMs)}
              </span>
              <span>
                总计 {fmtDuration(hoveredRec.ownDurationMs)}
                {hoveredRec.ttftMs !== undefined && hoveredRec.decodingMs !== undefined
                  ? ` · TTFT ${fmtDuration(hoveredRec.ttftMs)} · 解码 ${fmtDuration(hoveredRec.decodingMs)}`
                  : ''}
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

/** 拖拽像素 → 区间值（视口坐标反算） */
function rangeDraft(
  drag: { x0: number; x1: number },
  el: HTMLDivElement | null,
  domainStart: number,
  domainDuration: number,
): { start: number; end: number } | null {
  if (!el) return null
  const rect = el.getBoundingClientRect()
  const toValue = (x: number) => domainStart + clampFraction(x / Math.max(1, rect.width)) * domainDuration
  const a = toValue(Math.min(drag.x0, drag.x1))
  const b = toValue(Math.max(drag.x0, drag.x1))
  return { start: a, end: b }
}

/* ---------------- 检查器 ---------------- */

function Detail({ rec, onClose }: { rec: Rec; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const json = JSON.stringify(rec.payload, null, 2)
  return (
    <div className={s.details}>
      <div className={s.detailsHead}>
        <span className={s.detailsTitle}>{rec.label}</span>
        <button
          className={s.iconBtn}
          title="复制 payload"
          onClick={() => {
            void navigator.clipboard?.writeText(json)
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1200)
          }}
        >
          <Copy className="size-[13px]" />
          {copied ? '已复制' : ''}
        </button>
        <button className={s.iconBtn} onClick={onClose} title="关闭">
          关闭
        </button>
      </div>
      <div className={s.detailsBody}>
        <dl className={s.fields}>
          <dt>序号</dt>
          <dd>#{rec.seq}</dd>
          <dt>类型</dt>
          <dd>{rec.type}</dd>
          <dt>回合</dt>
          <dd>turn {rec.turn}</dd>
          {rec.step != null && (
            <>
              <dt>步骤</dt>
              <dd>step {rec.step}</dd>
            </>
          )}
          <dt>开始</dt>
          <dd>{clockMs(rec.startedAt)}</dd>
          <dt>耗时</dt>
          <dd>{fmtDuration(rec.ownDurationMs)}</dd>
          {rec.ttftMs !== undefined && (
            <>
              <dt>TTFT / 解码</dt>
              <dd>
                {fmtDuration(rec.ttftMs)} / {fmtDuration(rec.decodingMs)}
              </dd>
            </>
          )}
        </dl>

        {rec.content && (
          <>
            <div className={s.blockTitle}>内容</div>
            <pre className={s.block}>{rec.content}</pre>
          </>
        )}
        {rec.detail && (
          <>
            <div className={s.blockTitle}>结果</div>
            <pre className={s.block}>{rec.detail.slice(0, 6000)}</pre>
          </>
        )}
        <div className={s.blockTitle}>Payload</div>
        <pre className={s.block}>{json.slice(0, 6000)}</pre>
      </div>
    </div>
  )
}

/* ---------------- 主视图 ---------------- */

export function Trajectory({ events }: { events: SessionEvent[] }) {
  /** DSH：默认等宽序号轴；「时长」切真实时长；再开「实际时间」不压缩空闲 */
  const [actualDuration, setActualDuration] = useState(false)
  const [actualTime, setActualTime] = useState(false)
  const timelineMode: TimelineMode = actualDuration
    ? actualTime
      ? 'actual'
      : 'duration'
    : actualTime
      ? 'time'
      : 'sequence'

  const [collapseTools, setCollapseTools] = useState(false)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [collapsedTurns, setCollapsedTurns] = useState<Record<number, boolean>>({})

  const recs = useMemo(() => buildRecords(events), [events])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return recs
    return recs.filter((r) => r.content.toLowerCase().includes(q) || r.label.includes(query.trim()))
  }, [recs, query])

  const matchedIds = useMemo(
    () => (query.trim() ? new Set(filtered.map((r) => r.id)) : null),
    [filtered, query],
  )

  /** 折叠工具时，每个回合的工具行合并成一条汇总 */
  const rows = useMemo(() => {
    if (!collapseTools) return filtered
    const out: Rec[] = []
    let buffer: Rec[] = []
    const flush = () => {
      if (buffer.length === 0) return
      const first = buffer[0]
      out.push({
        ...first,
        id: `tools-${first.id}`,
        label: '工具调用',
        span: 'tool',
        content: `${buffer.filter((b) => b.type === 'tool.call').length} 次调用 · ${fmtDuration(
          (buffer[buffer.length - 1]?.ts ?? first.ts) - first.ts,
        )}`,
        ownDurationMs: (buffer[buffer.length - 1]?.ts ?? first.ts) - first.ts,
        detail: buffer.map((b) => `${b.label} ${shortTime(b.ts)}  ${b.content}`).join('\n'),
        payload: { collapsed: buffer.map((b) => ({ type: b.type, name: b.payload.name, ts: b.ts })) },
      })
      buffer = []
    }
    for (const r of filtered) {
      if (r.isTool) {
        buffer.push(r)
        continue
      }
      flush()
      out.push(r)
    }
    flush()
    return out
  }, [filtered, collapseTools])

  const turns = useMemo(() => {
    const map = new Map<number, Rec[]>()
    for (const r of rows) {
      const list = map.get(r.turn) ?? []
      list.push(r)
      map.set(r.turn, list)
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0])
  }, [rows])

  const pickedRec = rows.find((r) => r.id === picked) ?? null
  const allCollapsed = turns.length > 0 && turns.every(([t]) => collapsedTurns[t] === true)

  const paneRef = useRef<HTMLDivElement>(null)
  const atTail = useRef(true)
  useEffect(() => {
    const el = paneRef.current
    if (!el || !atTail.current) return
    el.scrollTop = el.scrollHeight
  }, [rows.length])

  return (
    <div className={cn('dsh-surface', s.root)}>
      <div className={s.toolbar}>
        <div className={s.toolbarInner}>
          <button
            type="button"
            className={s.toggle}
            aria-pressed={actualDuration}
            aria-label="按真实时长投影"
            title={actualDuration ? '使用等宽（序号）投影' : '使用真实时长投影'}
            onClick={() => setActualDuration((v) => !v)}
          >
            <svg className={s.toggleIcon} viewBox="0 0 16 16" fill="none" aria-hidden>
              <circle cx="8" cy="8" r="5.25" />
              <path d="M8 4.75V8l2.25 1.5" />
            </svg>
            时长
          </button>
          <button
            type="button"
            className={s.control}
            role="switch"
            aria-checked={actualTime}
            title="保留记录之间的真实空闲（不压缩）"
            onClick={() => setActualTime((v) => !v)}
          >
            <span>实际时间</span>
            <span className={s.controlTrack} data-on={actualTime} aria-hidden>
              <span className={s.controlThumb} />
            </span>
          </button>
          <span className={s.toolbarSpacer} />
          <button
            type="button"
            className={s.action}
            aria-pressed={allCollapsed}
            title={allCollapsed ? '展开所有回合' : '收起所有回合'}
            onClick={() =>
              setCollapsedTurns(
                allCollapsed ? {} : Object.fromEntries(turns.map(([t]) => [t, true])),
              )
            }
          >
            <span className={s.actionIcon} aria-hidden>
              {allCollapsed ? '⊞' : '⊟'}
            </span>
            轮次
          </button>
          <button
            type="button"
            className={s.action}
            aria-pressed={collapseTools}
            title={collapseTools ? '展开工具调用' : '折叠工具调用'}
            onClick={() => setCollapseTools((v) => !v)}
          >
            <span className={s.actionIcon} aria-hidden>
              {collapseTools ? '⊞' : '⊟'}
            </span>
            调用
          </button>
          <label className={s.search}>
            <Search className={s.toggleIcon} />
            <input
              className={s.searchInput}
              placeholder="搜索…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
      </div>

      <Timeline
        recs={recs}
        mode={timelineMode}
        matchedIds={matchedIds}
        selectedId={picked}
        onSelect={setPicked}
      />

      <div className={s.split}>
        <div
          className={s.tablePane}
          ref={paneRef}
          onScroll={(e) => {
            const el = e.currentTarget
            atTail.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          }}
        >
          <table className={s.table}>
            <thead>
              <tr>
                <th className={s.eventHeader}>事件</th>
                <th>内容</th>
              </tr>
            </thead>
            <tbody>
              {turns.length === 0 && (
                <tr>
                  <td colSpan={2} className={s.empty}>
                    还没有事件——发出第一条消息后会自动建立会话
                  </td>
                </tr>
              )}
              {turns.map(([turn, list]) => {
                const collapsed = collapsedTurns[turn] === true
                const first = list[0]
                const last = list[list.length - 1]
                const span = fmtDuration(last.ts - first.ts + (last.durationMs ?? 0))
                const hasError = list.some((r) => r.error)
                return (
                  <>
                    <tr
                      key={`turn-${turn}`}
                      className={s.turnRow}
                      data-turn-start="true"
                      data-turn-end="true"
                      data-error={hasError}
                      data-active={list.some((r) => r.id === picked)}
                      onClick={() => setCollapsedTurns((prev) => ({ ...prev, [turn]: !collapsed }))}
                    >
                      <td className={s.eventHeader}>
                        <span className={s.turnRail} />
                        <span className={s.turnLabel}>{collapsed ? `T${turn} ›` : `T${turn}`}</span>
                      </td>
                      <td className={s.eventCell}>
                        <span className={s.eventInner}>
                          <span className={s.turnMeta}>
                            回合 {turn} · {list.length} 条 · {span}
                          </span>
                        </span>
                      </td>
                    </tr>
                    {!collapsed &&
                      list.map((r) => (
                        <tr
                          key={r.id}
                          data-selected={picked === r.id}
                          data-error={r.error}
                          onClick={() => setPicked(picked === r.id ? null : r.id)}
                        >
                          <td className={s.eventHeader}>
                            {picked === r.id && <span className={s.selectionRail} />}
                            <span className={s.stepMark} data-step={r.step} />
                            <span className="dsh-cat" data-cat={r.span}>
                              {CAT_NAME[r.span]}
                            </span>
                            <span className={s.eventTime}>{shortTime(r.ts)}</span>
                          </td>
                          <td className={s.eventCell}>
                            <span className={s.eventInner}>
                              <span className={s.eventName}>{r.label}</span>
                              <span className={s.eventSep} />
                              <span className={s.eventText}>{r.content}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                  </>
                )
              })}
            </tbody>
          </table>
        </div>

        {pickedRec && <Detail rec={pickedRec} onClose={() => setPicked(null)} />}
      </div>
    </div>
  )
}


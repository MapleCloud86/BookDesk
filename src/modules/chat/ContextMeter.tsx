import { useEffect, useMemo, useRef, useState } from 'react'
import type { TokenUsage } from '@/modules/agent'
import type { SessionEvent } from './session/types'
import cv from './conversation.module.css'

/* ============================================================
   上下文占用环（对齐 DSH 的 ContextMeter）
   发送按钮左侧的 28px 圆环；点击展开 264px 面板，按
   系统提示词 / 工具 / 对话消息 三段给出占用的启发式估算。

   数据源：本会话最近一条带用量的 assistant.message —— 桥从 DSH 的
   contextPressure（分子/窗口）与 contextBreakdown（三段）投影读回。
   DSH 的分子优先取 projectedTokens，书案这条链路上拿不到，故退回
   pressureTokens（= 未缓存输入 + 缓存读 + 缓存写，prompt 侧口径）。
   两者都拿不到时整块不渲染 —— 与 DSH 「Renders nothing until a provider
   reports both pressure and a route capacity」一致。

   与 DSH 的一处刻意差异：DSH 的悬停提示用其 Tooltip 组件，书案这里用原生
   title，与相邻的用量芯片（.usageTrigger）保持同一惯例。
   ============================================================ */

/** 环几何：14px viewBox、2px 描边（DSH 同规格） */
const RADIUS = 5.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

type MeterKey = 'systemTokens' | 'toolsTokens' | 'messageTokens'

/** 面板图例：顺序即进度条分段顺序（DSH 同） */
const ROWS: { key: MeterKey; label: string; color: string }[] = [
  { key: 'systemTokens', label: '系统提示词', color: cv.meterSystem },
  { key: 'toolsTokens', label: '工具', color: cv.meterTools },
  { key: 'messageTokens', label: '对话消息', color: cv.meterMessages },
]

/** DSH 的紧凑数字：K / M，三位数以上不保留小数 */
function formatTokens(value: number): string {
  const scaled = (v: number) => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10))
  if (value < 1e3) return String(value)
  if (value < 1e6) return `${scaled(value / 1e3)}K`
  return `${scaled(value / 1e6)}M`
}

function occupancy(usage: TokenUsage) {
  const used = usage.pressureTokens
  const window = usage.contextWindow
  if (used == null || window == null || window <= 0) return null
  return { used, window, percent: Math.min(100, Math.round((used / window) * 100)) }
}

/** 本会话最近一条可读的用量（等价于 DSH 侧那两个投影的当前值） */
function latestUsage(events: SessionEvent[]): TokenUsage | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]
    if (ev.type !== 'assistant.message') continue
    const usage = ev.payload.usage as TokenUsage | null | undefined
    if (usage && occupancy(usage) !== null) return usage
  }
  return null
}

export function ContextMeter({
  events,
  context,
}: {
  events: SessionEvent[]
  /** 会话级上下文读数（来自 /api/usage 的投影缓存）；比逐条扫事件更权威 */
  context?: TokenUsage | null
}) {
  const usage = useMemo(() => {
    if (context && occupancy(context) !== null) return context
    return latestUsage(events)
  }, [events, context])
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)

  const occ = usage ? occupancy(usage) : null
  const available = occ !== null

  // 读数消失（切会话、回到草稿态）时收起面板
  useEffect(() => {
    if (!available && open) setOpen(false)
  }, [available, open])

  // 点外部或 Esc 关闭；DSH 同款：这个面板不盖遮罩
  useEffect(() => {
    if (!open || !available) return
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && rootRef.current?.contains(e.target) === true) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [available, open])

  if (!usage || !occ) return null

  const { percent, used, window: capacity } = occ
  const reading = `${percent}%`
  const label = `上下文已用 ${reading}`

  const hasBreakdown =
    usage.systemTokens != null && usage.toolsTokens != null && usage.messageTokens != null
  const breakdownTotal = hasBreakdown
    ? (usage.systemTokens ?? 0) + (usage.toolsTokens ?? 0) + (usage.messageTokens ?? 0)
    : 0
  // 没有分解（或分解为 0）时退化成一段整体占用 —— DSH 同
  const segments =
    !hasBreakdown || breakdownTotal === 0
      ? [{ key: 'total', color: '', width: percent }]
      : ROWS.map((row) => ({
          key: row.key,
          color: row.color,
          width: (percent * (usage[row.key] ?? 0)) / breakdownTotal,
        }))
  const drawnSegments = segments.filter((segment) => segment.width > 0)

  return (
    <span className={cv.meterRoot} ref={rootRef}>
      <button
        type="button"
        className={cv.meterTrigger}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
          <circle className={cv.meterTrack} cx="7" cy="7" r={RADIUS} />
          <circle
            className={cv.meterFill}
            cx="7"
            cy="7"
            r={RADIUS}
            strokeDasharray={`${(CIRCUMFERENCE * percent) / 100} ${CIRCUMFERENCE}`}
            transform="rotate(-90 7 7)"
          />
        </svg>
      </button>

      {open && (
        <div className={cv.meterPanel} role="dialog" aria-label="上下文已用">
          <div className={cv.meterHeader}>
            <span className={cv.meterHeadline}>上下文已用</span>
            <span className={cv.meterPercent}>{reading}</span>
            <span className={cv.meterFigures}>
              ~{formatTokens(used)} / {formatTokens(capacity)}
            </span>
          </div>

          <div className={cv.meterBar}>
            {drawnSegments.map((segment) => (
              <div
                key={segment.key}
                className={segment.color ? `${cv.meterSegment} ${segment.color}` : cv.meterSegment}
                style={{ width: `${segment.width}%` }}
              />
            ))}
          </div>

          {hasBreakdown && (
            <dl className={cv.meterRows}>
              {ROWS.map((row) => (
                <div key={row.key} className={cv.meterRow}>
                  <dt>
                    <span className={`${cv.meterSwatch} ${row.color}`} aria-hidden />
                    {row.label}
                  </dt>
                  <dd>~{formatTokens(usage[row.key] ?? 0)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </span>
  )
}

/* ============================================================
   阅读偏好（正文字号 / 正文栏宽度 / 双语对照）
   —— 宽度语义 1:1 对齐 DSH 对话界面的 WidthHandle：
      CONTENT_MIN=640、EDGE_BUDGET=176、自适应兜底 clamp(column*.64, 680..920)
   ============================================================ */

export type ReadingMode = 'paged' | 'scroll'
export type ReaderFont = 'hei' | 'song' | 'wenkai' | 'system'
export type ReaderLineHeight = 1.6 | 1.8 | 2
export const normalizeReaderFont = (font: unknown): ReaderFont => font === 'song' || font === 'wenkai' || font === 'system' ? font : 'hei'
export const normalizeReaderLineHeight = (height: unknown): ReaderLineHeight => height === 1.6 || height === 2 ? height : 1.8

export interface ReaderPrefs {
  mode: ReadingMode
  fontScale: number
  font: ReaderFont
  lineHeight: ReaderLineHeight
  /** null = 无用户偏好，按容器自适应（DSH: clamp(column*.64, 680..920)） */
  width: number | null
  /** 英译中双语对照（逐段显示译文）；默认关闭，旧偏好缺这个字段时也按关闭处理 */
  bilingual: boolean
}

const KEY = 'shuan.reader'

/** 正文最小宽度（DSH CONTENT_MIN） */
export const CONTENT_MIN = 640
/**
 * 正文两侧留给手柄/留白的预算。
 * DSH 取 176，但它的对话列更宽；我们的阅读列约 836px，
 * 用 176 会让上限(=660)等于自适应默认(=660)、无法加宽，故收到 128：
 * 每侧留 64px（24px 间距 + 16px 手柄带），拖拽区间 640..708。
 */
export const CONTENT_EDGE_BUDGET = 128
/** 无偏好时的兜底宽度（DSH: max(680, min(column*.64, 920))） */
export const WIDTH_DEFAULT = 680
/** 工具条 ± 步进 */
export const WIDTH_STEP = 40
/** 手柄命中带最大宽度（DSH: min(40px, …)） */
/** 手柄相对正文边缘的外移距离（DSH: +24px） */

/** 把偏好宽度解算成实际正文宽度（镜像 DSH resolveContentWidth + 安全下限） */
export function resolveContentWidth(column: number, pref: number | null): number {
  const col = column > 0 ? column : WIDTH_DEFAULT + CONTENT_EDGE_BUDGET
  const hardMin = Math.min(CONTENT_MIN, Math.max(320, col - 8))
  const max = Math.max(hardMin, col - CONTENT_EDGE_BUDGET)
  if (pref === null || !Number.isFinite(pref)) {
    return Math.round(Math.min(Math.max(WIDTH_DEFAULT, Math.min(col * 0.64, 920)), max))
  }
  return Math.round(Math.min(Math.max(pref, hardMin), max))
}

export function clampFontScale(s: number): number {
  if (!Number.isFinite(s)) return 1
  return Math.min(1.5, Math.max(0.8, Math.round(s * 10) / 10))
}

/** 兜底夹取（真正的上下限由 resolveContentWidth 按容器宽度决定） */
export function clampWidth(w: number): number {
  if (!Number.isFinite(w)) return WIDTH_DEFAULT
  return Math.min(1600, Math.max(320, Math.round(w)))
}

export function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const d = JSON.parse(raw) as Partial<ReaderPrefs>
      const w = typeof d.width === 'number' && Number.isFinite(d.width) && d.width > 0 ? clampWidth(d.width) : null
      return {
        fontScale: clampFontScale(d.fontScale ?? 1),
        font: normalizeReaderFont(d.font),
        lineHeight: normalizeReaderLineHeight(d.lineHeight),
        width: w,
        mode: d.mode === 'scroll' ? 'scroll' : 'paged',
        bilingual: d.bilingual === true,
      }
    }
  } catch {
    /* ignore */
  }
  return { fontScale: 1, font: 'hei', lineHeight: 1.8, width: null, mode: 'paged', bilingual: false }
}

export function saveReaderPrefs(p: ReaderPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    /* ignore */
  }
}

/* ============================================================
   对话区正文宽度（DSH 的 chat user width）
   默认 null = 自适应 clamp(680px, 对话列宽 × 0.64, 920px)；
   拖动两侧把手后写入固定值，可回到自适应。
   ============================================================ */

export const CHAT_WIDTH_MIN = 320
export const CHAT_WIDTH_MAX = 1600
const CHAT_KEY = 'shuan.chatWidth'

export function clampChatWidth(n: number): number {
  return Math.min(CHAT_WIDTH_MAX, Math.max(CHAT_WIDTH_MIN, Math.round(n)))
}

export function loadChatWidth(): number | null {
  try {
    const raw = localStorage.getItem(CHAT_KEY)
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) ? clampChatWidth(n) : null
  } catch {
    return null
  }
}

export function saveChatWidth(n: number | null): void {
  try {
    if (n == null) localStorage.removeItem(CHAT_KEY)
    else localStorage.setItem(CHAT_KEY, String(clampChatWidth(n)))
  } catch {
    /* 忽略 */
  }
}

/** 自适应列宽（与 DSH 的 clamp 一致） */
export function adaptiveChatWidth(column: number): number {
  return Math.round(Math.min(920, Math.max(680, column * 0.64)))
}

export function resolveChatWidth(column: number, pref: number | null): number {
  return pref == null ? adaptiveChatWidth(column) : clampChatWidth(pref)
}

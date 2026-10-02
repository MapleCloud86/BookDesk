import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type ReactNode,
} from 'react'
import type { Theme, WorkbenchDocument } from '@/platform/contracts'
import { getTheme, setTheme } from '@/platform/theme'
import { clampWidth, clampFontScale, normalizeReaderFont, normalizeReaderLineHeight, loadReaderPrefs, saveReaderPrefs, type ReaderFont, type ReaderLineHeight, type ReadingMode } from '@/platform/prefs'

/* ============================================================
   书案 · 运行时状态
   ============================================================ */

export interface WorkbenchState {
  documents: WorkbenchDocument[]
  activeDocumentId: string | null
  theme: Theme
  fontScale: number
  readerFont: ReaderFont
  lineHeight: ReaderLineHeight
  readingMode: ReadingMode
  /** 正文栏宽度偏好（px；null = 按容器自适应） */
  readerWidth: number | null
  /** 英译中双语对照：译文按可见段落逐段补在原文之下 */
  bilingual: boolean
  commandOpen: boolean
  leftOpen: boolean
  rightOpen: boolean
  activePanelId: string | null
  activeAnnotationId: string | null
  /**
   * 「跳到批注」信号：{ id, n }。
   * 单看 activeAnnotationId 无法区分「再次点击同一条批注」，
   * 用自增的 n 让阅读器每次点击都能重新滚动 + 闪烁。
   */
  annotationJump: { id: string; n: number } | null
}

export type WorkbenchAction =
  | { type: 'set-active-annotation'; id: string | null }
  /** 从批注面板点条目：定位到正文（可重复触发） */
  | { type: 'jump-to-annotation'; id: string }
  | { type: 'set-theme'; theme: Theme }
  | { type: 'set-font-scale'; scale: number }
  | { type: 'set-reader-font'; font: ReaderFont }
  | { type: 'set-line-height'; height: ReaderLineHeight }
  | { type: 'set-reading-mode'; mode: ReadingMode }
  | { type: 'set-reader-width'; width: number | null }
  | { type: 'set-bilingual'; on: boolean }
  | { type: 'toggle-command'; open?: boolean }
  | { type: 'toggle-left'; open?: boolean }
  | { type: 'toggle-right'; open?: boolean }
  | { type: 'set-active-panel'; id: string | null }
  | { type: 'set-document-progress'; id: string; progress: number }

function reducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case 'set-active-annotation':
      return { ...state, activeAnnotationId: action.id }
    case 'jump-to-annotation':
      return {
        ...state,
        activeAnnotationId: action.id,
        annotationJump: { id: action.id, n: (state.annotationJump?.n ?? 0) + 1 },
      }
    case 'set-theme':
      return { ...state, theme: action.theme }
    case 'set-font-scale':
      return { ...state, fontScale: clampFontScale(action.scale) }
    case 'set-reader-font':
      return { ...state, readerFont: normalizeReaderFont(action.font) }
    case 'set-line-height':
      return { ...state, lineHeight: normalizeReaderLineHeight(action.height) }
    case 'set-reading-mode':
      return { ...state, readingMode: action.mode }
    case 'set-reader-width':
      return {
        ...state,
        readerWidth: action.width === null ? null : clampWidth(action.width),
      }
    case 'set-bilingual':
      return { ...state, bilingual: action.on }
    case 'toggle-command':
      return { ...state, commandOpen: action.open ?? !state.commandOpen }
    case 'toggle-left':
      return { ...state, leftOpen: action.open ?? !state.leftOpen }
    case 'toggle-right':
      return { ...state, rightOpen: action.open ?? !state.rightOpen }
    case 'set-active-panel':
      return { ...state, activePanelId: action.id }
    case 'set-document-progress':
      return {
        ...state,
        documents: state.documents.map((d) =>
          d.id === action.id ? { ...d, progress: action.progress } : d,
        ),
      }
    default:
      return state
  }
}

export interface WorkbenchApi {
  state: WorkbenchState
  dispatch: React.Dispatch<WorkbenchAction>
  activeDocument: WorkbenchDocument | null
}

const WorkbenchContext = createContext<WorkbenchApi | null>(null)

export function WorkbenchProvider({
  documents,
  children,
}: {
  documents: WorkbenchDocument[]
  children: ReactNode
}) {
  const initial = useMemo<WorkbenchState>(
    () => ({
      documents,
      activeDocumentId: documents[0]?.id ?? null,
      theme: getTheme(),
      fontScale: loadReaderPrefs().fontScale,
      readerFont: loadReaderPrefs().font,
      lineHeight: loadReaderPrefs().lineHeight,
      readingMode: loadReaderPrefs().mode,
      readerWidth: loadReaderPrefs().width,
      bilingual: loadReaderPrefs().bilingual,
      commandOpen: false,
      leftOpen: true,
      rightOpen: true,
      activePanelId: 'notes',
      activeAnnotationId: null,
      annotationJump: null,
    }),
    [documents],
  )

  const [state, dispatch] = useReducer(reducer, initial)

  // 主题应用到 <html>，供 light-dark() 解析（与首页共享）
  useEffect(() => {
    setTheme(state.theme)
  }, [state.theme])

  // 阅读偏好（字号 / 正文宽度 / 阅读模式 / 双语）本地记忆
  useEffect(() => {
    saveReaderPrefs({
      fontScale: state.fontScale,
      font: state.readerFont,
      lineHeight: state.lineHeight,
      width: state.readerWidth,
      mode: state.readingMode,
      bilingual: state.bilingual,
    })
  }, [state.fontScale, state.readerWidth, state.readingMode, state.bilingual, state.readerFont, state.lineHeight])

  const activeDocument =
    state.documents.find((d) => d.id === state.activeDocumentId) ?? null

  const api = useMemo<WorkbenchApi>(
    () => ({
      state,
      dispatch,
      activeDocument,
    }),
    [state, activeDocument],
  )

  return <WorkbenchContext.Provider value={api}>{children}</WorkbenchContext.Provider>
}

export function useWorkbench(): WorkbenchApi {
  const ctx = useContext(WorkbenchContext)
  if (!ctx) throw new Error('useWorkbench 必须在 <WorkbenchProvider> 内使用')
  return ctx
}

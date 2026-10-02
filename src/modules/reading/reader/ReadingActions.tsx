/* 仅收拢正文工具，整页导航和右侧专注入口保持原位。 */
import { useCallback, useRef, useState } from 'react'
import { Languages, ArrowLeftRight } from 'lucide-react'
import { IconFocus, IconTextSize } from '@/platform/ui/icons'
import { ExpandableActionBar } from '@/platform/ui/expandable-action-bar/expandable-action-bar'
import { Popover, PopoverAnchor, PopoverContent } from '@/platform/ui/popover'
import { useWorkbench } from '../state'
import { TypographyPanel } from './TypographyPanel'
import type { useReaderFont } from './fonts'
import type { useTranslation } from '../translate'
import s from './ReadingActions.module.css'

export function ReadingActions({ width, columnWidth, font, translation, clearSelection }: {
  width: number; columnWidth: number; font: ReturnType<typeof useReaderFont>;
  translation: ReturnType<typeof useTranslation>; clearSelection: () => void
}) {
  const { state, dispatch } = useWorkbench()
  const [expanded, setExpanded] = useState(false)
  const [panel, setPanel] = useState<'typography' | 'mode' | null>(null)
  const typographyRef = useRef<HTMLButtonElement>(null)
  const modeRef = useRef<HTMLButtonElement>(null)
  const dismissIgnore = useCallback((target: Element) => Boolean(target.closest('[data-reading-control]')), [])
  const focusMode = !state.leftOpen && !state.rightOpen
  return <div className={s.toolbar} data-reader-controls>
    <div className={s.root}>
    <ExpandableActionBar dismissIgnore={dismissIgnore} size="sm" expanded={expanded || panel !== null} onExpandedChange={setExpanded} items={[
      { id: 'mode', label: state.readingMode === 'paged' ? '横向翻页' : '纵向滚动', ariaLabel: '阅读模式', icon: <ArrowLeftRight size={16} />, buttonRef: modeRef, hasPopup: 'dialog', popupOpen: panel === 'mode', onClick: () => setPanel(panel === 'mode' ? null : 'mode') },
      { id: 'typography', label: '排版', icon: <IconTextSize size={16} />, buttonRef: typographyRef, hasPopup: 'dialog', popupOpen: panel === 'typography', onClick: () => setPanel(panel === 'typography' ? null : 'typography') },
      { id: 'bilingual', label: '双语', icon: <Languages size={16} />, pressed: state.bilingual, active: state.bilingual, title: '英译中双语对照：可见英文段落发送到 Google 翻译，译文缓存在本机', onClick: () => { clearSelection(); dispatch({ type: 'set-bilingual', on: !state.bilingual }) } },
    ]} />
    <TypographyPanel width={width} columnWidth={columnWidth} open={panel === 'typography'} onOpenChange={(open) => setPanel(open ? 'typography' : null)} anchorRef={typographyRef} />
    <Popover open={panel === 'mode'} onOpenChange={(open) => setPanel(open ? 'mode' : null)}>
      <PopoverAnchor virtualRef={modeRef} />
      <PopoverContent data-reading-control className={s.panel} aria-label="翻页方式" align="start" onCloseAutoFocus={(event) => { event.preventDefault(); modeRef.current?.focus() }}>
        <label className={s.mode}>阅读模式<select aria-label="阅读模式" value={state.readingMode} onChange={(event) => {
          clearSelection(); dispatch({ type: 'set-reading-mode', mode: event.target.value === 'scroll' ? 'scroll' : 'paged' })
        }}><option value="paged">横向翻页</option><option value="scroll">纵向滚动</option></select></label>
      </PopoverContent>
    </Popover>
    <div className={s.status} aria-live="polite">
      <span data-font-status={font.status}>
        {font.status === 'loading' && <><span className={s.dot} />字体加载中</>}
        {font.status === 'error' && <button onClick={font.retry}>字体加载失败 · 重试</button>}
      </span>
      {state.bilingual && translation.state === 'running' && <span><span className={s.dot} />译 {translation.done}</span>}
      {state.bilingual && (translation.state === 'unavailable' || translation.failed > 0) && <button onClick={translation.retry}>{translation.state === 'unavailable' ? '译文不可用 · 重试' : `${translation.failed} 段未译 · 重试`}</button>}
    </div>
    </div>
    <button className={`${s.focus} ${focusMode ? s.focusOn : ''}`} aria-pressed={focusMode} onClick={() => {
      dispatch({ type: 'toggle-left', open: focusMode }); dispatch({ type: 'toggle-right', open: focusMode })
    }}><IconFocus size={15} />{focusMode ? '退出专注' : '专注阅读'}</button>
  </div>
}

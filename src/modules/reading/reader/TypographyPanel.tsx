import type { RefObject } from 'react'
/* 集中提供阅读排版设置；修改偏好由工作台记忆并保持阅读位置。 */
import { Popover, PopoverContent, PopoverTrigger, PopoverAnchor } from '@/platform/ui/popover'
import { IconTextSize, IconMinus, IconPlus } from '@/platform/ui/icons'
import { normalizeReaderFont, normalizeReaderLineHeight, resolveContentWidth, WIDTH_STEP } from '@/platform/prefs'
import { useWorkbench } from '../state'
import { READER_FONTS } from './fonts'
import s from './TypographyPanel.module.css'

export function TypographyPanel({ width, columnWidth, open, onOpenChange, anchorRef }: { width: number; columnWidth: number; open?: boolean; onOpenChange?: (open: boolean) => void; anchorRef?: RefObject<HTMLButtonElement> }) {
  const { state, dispatch } = useWorkbench()
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {anchorRef ? <PopoverAnchor virtualRef={anchorRef} /> : <PopoverTrigger className={s.trigger}><IconTextSize size={16} />排版</PopoverTrigger>}
      <PopoverContent data-reading-control className={s.panel} align="start" aria-label="阅读排版" onCloseAutoFocus={anchorRef ? (event) => { event.preventDefault(); anchorRef.current?.focus() } : undefined}>
        <h2 className={s.title}>阅读排版</h2>
        <label className={s.row}>字体
          <select aria-label="正文字体" value={state.readerFont} onChange={(e) => dispatch({ type: 'set-reader-font', font: normalizeReaderFont(e.target.value) })}>
            {READER_FONTS.map((font) => <option key={font.id} value={font.id}>{font.label}</option>)}
          </select>
        </label>
        <div className={s.row}><span>字号</span><div className={s.stepper}>
          <button aria-label="缩小字号" disabled={state.fontScale <= 0.8} onClick={() => dispatch({ type: 'set-font-scale', scale: state.fontScale - 0.1 })}><IconMinus size={16} /></button>
          <output>{Math.round(19 * state.fontScale)} px</output>
          <button aria-label="放大字号" disabled={state.fontScale >= 1.5} onClick={() => dispatch({ type: 'set-font-scale', scale: state.fontScale + 0.1 })}><IconPlus size={16} /></button>
        </div></div>
        <label className={s.row}>行距
          <select aria-label="正文行距" value={state.lineHeight} onChange={(e) => dispatch({ type: 'set-line-height', height: normalizeReaderLineHeight(Number(e.target.value)) })}>
            <option value="1.6">紧凑 · 1.6 倍</option><option value="1.8">舒适 · 1.8 倍</option><option value="2">宽松 · 2 倍</option>
          </select>
        </label>
        <div className={s.row}><span>宽度</span><div className={s.stepper}>
          <button aria-label="收窄正文" onClick={() => dispatch({ type: 'set-reader-width', width: resolveContentWidth(columnWidth, width - WIDTH_STEP) })}><IconMinus size={16} /></button>
          <output>{width}</output>
          <button aria-label="加宽正文" onClick={() => dispatch({ type: 'set-reader-width', width: resolveContentWidth(columnWidth, width + WIDTH_STEP) })}><IconPlus size={16} /></button>
        </div></div>
        <button className={s.reset} onClick={() => {
          dispatch({ type: 'set-reader-font', font: 'hei' }); dispatch({ type: 'set-font-scale', scale: 1 })
          dispatch({ type: 'set-line-height', height: 1.8 }); dispatch({ type: 'set-reader-width', width: null })
        }}>恢复默认排版</button>
        <p className={s.hint}>设置自动保存。首次选用字体需要加载，期间可继续阅读。</p>
      </PopoverContent>
    </Popover>
  )
}

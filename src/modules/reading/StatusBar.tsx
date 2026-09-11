import { useWorkbench } from '@/modules/reading/state'
import { getAllPanels, getAgents, getReaderKinds } from '@/platform/registry'
import s from './StatusBar.module.css'

const KIND_LABEL: Record<string, string> = { paper: '论文', article: '文章', book: '书章' }

function countChars(text: string[]): number {
  return text.join('').length
}

export function StatusBar() {
  const { activeDocument } = useWorkbench()

  const readers = getReaderKinds().filter((k) => k !== 'fallback').length
  const panels = getAllPanels().length
  const agents = getAgents().length

  const chars = activeDocument
    ? countChars(activeDocument.blocks.flatMap((b) => (b.type === 'list' ? b.items : 'text' in b ? [b.text] : [])))
    : 0
  const progress = activeDocument ? Math.round((activeDocument.progress ?? 0) * 100) : 0

  return (
    <footer className={s.bar}>
      <div className={s.group}>
        {activeDocument ? (
          <>
            <span className={s.item}>{KIND_LABEL[activeDocument.kind] ?? activeDocument.kind}</span>
            <span className={s.sep} />
            <span className={s.item}>约 {chars} 字</span>
            <span className={s.sep} />
            <span className={s.item}>
              <span className={s.progressBar}>
                <span className={s.progressFill} style={{ width: `${progress}%` }} />
              </span>
              {progress}%
            </span>
          </>
        ) : (
          <span className={s.itemMuted}>未打开文档</span>
        )}
      </div>

      <div className={`${s.group} ${s.right}`}>
        <span className={s.itemMuted}>
          {readers} 阅读器 · {panels} 面板
        </span>
        <span className={s.sep} />
        <span className={s.item} title="Agent 扩展点状态">
          <span className={s.dot} />
          {agents} Agent
        </span>
        <span className={`${s.itemMuted} ${s.agentHint}`}>待接入 DSH</span>
        <span className="kbd">⌘K</span>
      </div>
    </footer>
  )
}

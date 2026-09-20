import { getReader } from '@/platform/registry'
import { useWorkbench } from '@/modules/reading/state'
import s from './ReaderHost.module.css'
import { scrollReaderToElement } from './reader/navigation'

/* ============================================================
   阅读区宿主：按当前文档的 kind 动态挂载对应阅读器
   ============================================================ */

export function ReaderHost() {
  const { activeDocument, state } = useWorkbench()

  // 阅读页总会带一篇文档（ReadingView 传 documents:[doc]），这里只是兜底
  if (!activeDocument) return <div className={s.fallback}>没有打开文档。</div>

  const reader = getReader(activeDocument.kind)
  const Comp = reader?.component

  if (!Comp) {
    return (
      <div className={s.fallback}>
        没有为内容类型「{activeDocument.kind}」注册阅读器。请调用 registerReader() 添加。
      </div>
    )
  }

  return (
    <div className={s.host}>
      <Comp
        document={activeDocument}
        activeAnnotationId={state.activeAnnotationId}
        onAnchor={(a) => {
          const el = document.getElementById(a.blockId)
          if (el) scrollReaderToElement(el)
        }}
      />
    </div>
  )
}

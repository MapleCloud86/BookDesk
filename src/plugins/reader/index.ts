import { registerReader } from '@/platform/registry'
import { ReaderView } from './ReaderView'

/* ============================================================
   阅读器插件：为每种内容 kind 注册一个阅读器。
   新增一种内容类型时，只需在这里（或你的插件里）多注册一行。
   ============================================================ */

export function registerReaders() {
  registerReader({ kind: 'paper', name: '论文阅读器', component: ReaderView })
  registerReader({ kind: 'article', name: '文章阅读器', component: ReaderView })
  registerReader({ kind: 'book', name: '书章阅读器', component: ReaderView })
  // 兜底阅读器：未知内容类型也总能渲染
  registerReader({ kind: 'fallback', name: '通用阅读器', component: ReaderView })
}

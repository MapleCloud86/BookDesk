import { registerCommand } from '@/platform/registry'
import { registerReaders } from './reader'
import { registerToc } from './toc/TocPanel'
import { registerNotes } from './notes/NotesPanel'
import { registerReferences } from './references/ReferencesPanel'

/* ============================================================
   书案 · 内置插件启动器
   所有内置插件在此注册。第三方插件（包括 DeepSeek Harness
   Agent）只需在自己的入口调用同样的 register* API。
   ============================================================ */

let booted = false

export function bootPlugins(): void {
  if (booted) return
  booted = true

  registerReaders()
  registerToc()
  // 大纲面板与目录（left 插槽）读同一份 outline，内容重叠：实现文件已删，只保留目录。
  registerNotes()
  registerReferences()
  // 阅读页不再挂 Agent 面板（对话只属于主界面，两者定位不同）：面板实现已删，
  // AgentExtension / AgentHost 契约与 registerAgent 保留在 core 里，需要时可另写一个面板接入。

  // 示例：插件贡献的无状态命令（不依赖运行时状态）
  registerCommand({
    id: 'docs-harness',
    title: '打开 DeepSeek Harness 开发者文档',
    group: '接入',
    keywords: ['harness', 'dsh', 'docs', '文档', '接入'],
    run: () =>
      window.open(
        'https://deepseek-harness.github.io/deepseek-harness/guide/quickstart',
        '_blank',
      ),
  })

  registerCommand({
    id: 'source-harness',
    title: '查看 DeepSeek Harness 源码',
    group: '接入',
    keywords: ['github', 'harness', '源码'],
    run: () => window.open('https://github.com/deepseek-ai/deepseek-harness', '_blank'),
  })
}

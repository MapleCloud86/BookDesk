import { useMemo } from 'react'
import { useWorkbench } from '@/modules/reading/state'
import { getCommands } from '@/platform/registry'
import { navigate } from '@/platform/router'
import type { Dispatch } from 'react'
import type { WorkbenchAction, WorkbenchState } from '@/modules/reading/state'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/platform/ui/command'

/* ============================================================
   命令面板（⌘K）—— shadcn Command + Dialog
   ============================================================ */

interface CmdItem {
  id: string
  title: string
  group: string
  keywords: string[]
  run: () => void
}

const GROUP_ORDER = ['文档', '视图', '接入', '帮助', '其他']

function buildItems(state: WorkbenchState, dispatch: Dispatch<WorkbenchAction>): CmdItem[] {
  const items: CmdItem[] = []

  items.push(
    {
      id: 'toggle-theme',
      title: state.theme === 'paper' ? '切换为墨色主题' : '切换为纸质主题',
      group: '视图',
      keywords: ['主题', 'theme', 'dark', 'light'],
      run: () => dispatch({ type: 'set-theme', theme: state.theme === 'paper' ? 'ink' : 'paper' }),
    },
    {
      id: 'focus-mode',
      title: state.leftOpen || state.rightOpen ? '专注阅读（隐藏侧栏）' : '退出专注（显示侧栏）',
      group: '视图',
      keywords: ['专注', 'focus', '侧栏'],
      run: () => {
        const open = !(state.leftOpen || state.rightOpen)
        dispatch({ type: 'toggle-left', open })
        dispatch({ type: 'toggle-right', open })
      },
    },
    {
      id: 'toggle-left',
      title: state.leftOpen ? '隐藏目录' : '显示目录',
      group: '视图',
      keywords: ['目录', 'toc', '侧栏'],
      run: () => dispatch({ type: 'toggle-left' }),
    },
    {
      id: 'toggle-right',
      title: state.rightOpen ? '隐藏右侧面板' : '显示右侧面板',
      group: '视图',
      keywords: ['面板', 'panel'],
      run: () => dispatch({ type: 'toggle-right' }),
    },
    {
      id: 'overview',
      title: '回到书库',
      group: '视图',
      keywords: ['图书馆', '书库', '返回', 'home', 'library'],
      run: () => navigate('#/library'),
    },
    {
      id: 'architecture',
      title: '查看系统架构',
      group: '视图',
      keywords: ['架构', 'architecture', '结构', '系统'],
      run: () => navigate('#/architecture'),
    },
  )

  for (const c of getCommands()) {
    items.push({
      id: c.id,
      title: c.title,
      group: c.group ?? '其他',
      keywords: c.keywords ?? [],
      run: c.run,
    })
  }

  return items
}

export function CommandPalette() {
  const { state, dispatch } = useWorkbench()
  const items = useMemo(() => buildItems(state, dispatch), [state, dispatch])

  const groups = useMemo(() => {
    const m = new Map<string, CmdItem[]>()
    for (const it of items) {
      const list = m.get(it.group) ?? []
      list.push(it)
      m.set(it.group, list)
    }
    return [...m.entries()].sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]))
  }, [items])

  const run = (item: CmdItem) => {
    dispatch({ type: 'toggle-command', open: false })
    item.run()
  }

  return (
    <CommandDialog
      open={state.commandOpen}
      onOpenChange={(open) => dispatch({ type: 'toggle-command', open })}
    >
      <CommandInput placeholder="输入命令或搜索文档…" autoFocus />
      <CommandList>
        <CommandEmpty>没有匹配的命令</CommandEmpty>
        {groups.map(([group, list]) => (
          <CommandGroup key={group} heading={group}>
            {list.map((item) => (
              <CommandItem
                key={item.id}
                value={item.title}
                keywords={item.keywords}
                onSelect={() => run(item)}
              >
                {item.title}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  )
}

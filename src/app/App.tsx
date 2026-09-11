import { useEffect, useState, type ReactNode } from 'react'
import { LibraryProvider } from '@/modules/library'
import { DevProfiler } from '@/platform/dev-profiler'
import { SessionProvider } from '@/modules/chat'
import { AgentShell, type ShellSection } from '@/app/AgentShell'
import { HomePage } from '@/modules/library'
import { ReadingView } from '@/modules/reading'
import { ArchitecturePage } from '@/app/architecture/ArchitecturePage'
import { NotesPage, PluginsPage, SettingsPage, SkillsPage } from '@/app/pages/pages'
import { Toaster } from '@/platform/ui/sonner'
import s from './App.module.css'
import { TooltipProvider } from '@/platform/ui/tooltip'
import { useRenderProbe } from '@/platform/dev-profiler'

/** 轻量哈希路由
 *  壳层（左栏 + 右主区）：#/ 对话 · #/library 图书馆 · #/notes 笔记
 *                        #/plugins 插件 · #/skills Skill · #/settings 设置
 *  独立整页：#/read/:id 阅读器 · #/architecture 系统架构
 */
function useHashRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => {
    const onChange = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return hash
}

const ROUTES: { prefix: string; section: ShellSection }[] = [
  { prefix: '#/library', section: 'library' },
  { prefix: '#/notes', section: 'notes' },
  { prefix: '#/plugins', section: 'plugins' },
  { prefix: '#/skills', section: 'skills' },
  { prefix: '#/settings', section: 'settings' },
]

function Router() {
  useRenderProbe('router')
  const route = useHashRoute()
  const [skillPrompt, setSkillPrompt] = useState<string | null>(null)

  // 整页视图：阅读器与架构页不套壳层
  if (route.startsWith('#/read/')) {
    return (
      <div key={`read:${route}`} className={`${s.pageWrap} anim-page`}>
        <ReadingView bookId={decodeURIComponent(route.slice('#/read/'.length))} />
      </div>
    )
  }
  if (route.startsWith('#/architecture')) {
    return (
      <div key="architecture" className={`${s.pageWrap} anim-page`}>
        <ArchitecturePage />
      </div>
    )
  }

  const matched = ROUTES.find((r) => route.startsWith(r.prefix))
  const section: ShellSection = matched ? matched.section : 'chat'

  let page: ReactNode = null
  if (section === 'library') page = <DevProfiler id="library"><HomePage /></DevProfiler>
  else if (section === 'notes') page = <NotesPage />
  else if (section === 'plugins') page = <PluginsPage />
  else if (section === 'skills') page = <SkillsPage onUse={setSkillPrompt} />
  else if (section === 'settings') page = <SettingsPage />

  return (
    <DevProfiler id="shell">
    <AgentShell
      active={section}
      pendingPrompt={skillPrompt}
      onPendingConsumed={() => setSkillPrompt(null)}
    >
      {page}
    </AgentShell>
    </DevProfiler>
  )
}

export default function App() {
  useRenderProbe('app')
  return (
    <LibraryProvider>
      <SessionProvider>
        <TooltipProvider delayDuration={150}>
          <Router />
        </TooltipProvider>
        <Toaster richColors position="bottom-right" />
      </SessionProvider>
    </LibraryProvider>
  )
}

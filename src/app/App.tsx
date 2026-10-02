import { canConfigure } from '@/platform/access'
import { useEffect, useState, type ReactNode } from 'react'
import { LibraryProvider } from '@/modules/library'
import { BridgeHost, setShellSection } from '@/modules/chat'
import { DevProfiler } from '@/platform/dev-profiler'
import { SessionProvider } from '@/modules/chat'
import { AgentShell, type ShellSection } from '@/app/AgentShell'
import { HomePage } from '@/modules/library'
import { ReadingView, ReadingEntryProvider } from '@/modules/reading'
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

  /**
   * 当前页签写进模块级状态：桥链路常驻在 App 层，拿不到路由的局部变量，
   * 而 ui.state 工具要靠它告诉模型「用户现在在看哪里」。
   *
   * ⚠️ 这个 effect **必须写在下面两个整页视图的早退之前**：早退会让 hook 数量随路由变化，
   * React 会抛 "Rendered more hooks than during the previous render"，
   * 表现为「跳转后页面不更新，必须刷新才显示」。
   */
  const matched = ROUTES.find((r) => route.startsWith(r.prefix))
  const section: ShellSection = matched ? matched.section : 'chat'
  useEffect(() => {
    setShellSection(
      route.startsWith('#/read/')
        ? 'reader'
        : route.startsWith('#/architecture')
          ? 'architecture'
          : section,
    )
  }, [route, section])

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

  let page: ReactNode = null
  if (section === 'library') page = <DevProfiler id="library"><HomePage /></DevProfiler>
  else if (section === 'notes') page = <NotesPage />
  else if (section === 'plugins') page = <PluginsPage />
  else if (section === 'skills') page = <SkillsPage onUse={setSkillPrompt} />
  else if (section === 'settings') page = canConfigure() ? <SettingsPage /> : <p>此页面仅对主人账号开放。</p>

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
        {/*
          桥链路宿主：连接 + 工具处理器 + 会话事件，必须活在路由之外 ——
          挂在对话页上时，用户切到图书馆/阅读页就会连带断链，
          在途的工具调用会失败、后续事件会丢。
        */}
        <BridgeHost />
        <TooltipProvider delayDuration={150}>
          <ReadingEntryProvider>
            <Router />
          </ReadingEntryProvider>
        </TooltipProvider>
        <Toaster richColors position="bottom-right" />
      </SessionProvider>
    </LibraryProvider>
  )
}

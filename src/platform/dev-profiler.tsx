import { Profiler, type ReactNode } from 'react'

/* ============================================================
   开发期渲染探针（仅 dev 构建启用；生产构建下是零开销透传）

   给"重渲染"这类性能问题提供**可测证据**，而不是靠感觉：

     __shuanProfiler.report()   // { renders: { 组件: 次数 }, commits: { 区域: { commits, actualMs } } }
     __shuanProfiler.reset()

   用法两种：
     1) useRenderProbe('toolbar')  —— 精确记录某个组件体执行了几次（组件内调用）
     2) <DevProfiler id="library">…</DevProfiler> —— 记录子树每次 commit 的耗时
   ============================================================ */

export interface RenderStats {
  commits: number
  actualMs: number
}

interface Probe {
  report(): { renders: Record<string, number>; commits: Record<string, RenderStats> }
  reset(): void
}

declare global {
  interface Window {
    __shuanProfiler?: Probe
  }
}

const renders: Record<string, number> = {}
const commits: Record<string, RenderStats> = {}

function probe(): Probe {
  if (!window.__shuanProfiler) {
    window.__shuanProfiler = {
      report: () => ({
        renders: JSON.parse(JSON.stringify(renders)) as Record<string, number>,
        commits: JSON.parse(JSON.stringify(commits)) as Record<string, RenderStats>,
      }),
      reset: () => {
        for (const k of Object.keys(renders)) delete renders[k]
        for (const k of Object.keys(commits)) delete commits[k]
      },
    }
  }
  return window.__shuanProfiler
}

/** 记录一次组件渲染（在组件体内调用；无 hooks，可无条件调用） */
export function useRenderProbe(name: string): void {
  if (!import.meta.env.DEV) return
  probe()
  renders[name] = (renders[name] ?? 0) + 1
}

export function DevProfiler({ id, children }: { id: string; children: ReactNode }) {
  if (!import.meta.env.DEV) return <>{children}</>
  probe()
  return (
    <Profiler
      id={id}
      onRender={(_id, _phase, actualDuration) => {
        const s = (commits[id] ??= { commits: 0, actualMs: 0 })
        s.commits += 1
        s.actualMs += actualDuration
      }}
    >
      {children}
    </Profiler>
  )
}

import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { TOOLS, buildToolEnv, runTool } from '@/modules/agent'
import type { StewardAction, StewardSuggestion } from '@/modules/agent'
import { ACTION_LABEL, ACTION_SCOPE } from '@/modules/agent'
import { useLibraryView } from '@/modules/library'
import { useSession } from '@/modules/chat/session/store'
import { mapDshEvent, resetDshEventMapping } from './session/dsh-events'
import { connectBridgeStream, setSessionHandlers, setToolHandler } from './bridge-stream'
import { consumeUserEcho, getShellSection, setRunningSession } from './bridge-state'
import { settleStewardSuggestions } from './steward-actions'

/* ============================================================
   桥链路宿主（常驻，不随路由卸载）
   为什么必须在 App 层：这一条链路既服务工具调用也服务会话事件，
   一旦挂在对话页上，用户切到图书馆 / 阅读页就会连带断开 ——
   在途的工具调用会失败、后续事件会丢。所以连接与处理器放这里，
   对话页只负责发消息与渲染。
   ============================================================ */

export function BridgeHost() {
  const session = useSession()
  const lib = useLibraryView()
  // 处理器长期存活，必须读最新值而不是闭包里的快照
  const sessionRef = useRef(session)
  const libRef = useRef(lib)
  sessionRef.current = session
  libRef.current = lib

  useEffect(() => connectBridgeStream(), [])

  useEffect(() => {
    setToolHandler(async (name, args) => {
      // 写动作：模型只提交建议，落不落地由书案的信任档决定
      if (name === 'propose_actions') {
        const raw = Array.isArray(args.actions) ? (args.actions as Record<string, unknown>[]) : []
        const list: StewardSuggestion[] = []
        for (const item of raw.slice(0, 3)) {
          const payload = item?.payload as StewardAction | undefined
          const kind = payload && typeof payload.kind === 'string' ? payload.kind : ''
          // 白名单校验：桥不替书案过滤，未知 kind 直接丢掉
          if (!kind || !(kind in ACTION_SCOPE)) continue
          list.push({
            id: `dsh-${Date.now()}-${list.length}`,
            kind: kind as StewardSuggestion['kind'],
            title: typeof item?.title === 'string' && item.title ? item.title : (ACTION_LABEL[kind] ?? kind),
            description: typeof item?.description === 'string' ? item.description : '',
            payload: payload as StewardAction,
          })
        }
        if (list.length === 0) {
          return { ok: false, error: '没有可提交的建议：每条都要有 title 与合法的 payload.kind（id 需取自工具结果）' }
        }
        settleStewardSuggestions({ lib: libRef.current, session: sessionRef.current }, list)
        return { ok: true, content: `已提交 ${list.length} 条建议，书案已按信任档处理（用户可在卡片上撤销）。` }
      }

      // 只读工具：复用 agent 的 runTool（与离线 mock 同一套实现）
      if (!TOOLS.some((t) => t.name === name)) return { ok: false, error: `未知工具：${name}` }
      const current = sessionRef.current
      const state = libRef.current.getState()
      const result = runTool(
        { id: `mcp-${Date.now()}`, name, args },
        buildToolEnv(state, current.events, getShellSection(), state.view),
      )
      const content = result.content.length > 20000 ? `${result.content.slice(0, 20000)}…（已截断）` : result.content
      return result.ok ? { ok: true, content } : { ok: false, error: content }
    })
    return () => setToolHandler(null)
  }, [])

  useEffect(() => {
    setSessionHandlers({
      onEvent: (sessionId, event) => {
        // 只处理当前会话：切走后到达的事件不入库（已知限制，见迁移计划 §9.4）
        const current = sessionRef.current
        if (sessionId !== current.currentId()) return
        const mapped = mapDshEvent(event)
        if (!mapped) return
        // 本地先行 append 的那条用户消息：DSH 回显只用来配对，不再建行
        if (mapped.type === 'user.message' && consumeUserEcho()) return
        current.append(mapped.type, mapped.payload)
      },
      onStatus: (sessionId, status) => {
        if (sessionId !== sessionRef.current.currentId()) return
        setRunningSession(status === 'running' ? sessionId : null)
      },
      onBridgeError: (message) => toast.error(message),
    })
    return () => setSessionHandlers(null)
  }, [])

  // 切换会话时清掉 callId→工具名 的配对状态（它是按会话累积的）
  useEffect(() => {
    resetDshEventMapping()
  }, [session.activeId])

  return null
}

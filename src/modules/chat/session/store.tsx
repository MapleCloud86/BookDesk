import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { loadKey, saveKey, deleteKey, registerStorageFlusher, readStorageEntries, adoptStorageEntries } from '@/platform/storage/kv'
import { isDesktop } from '@/platform/desktop'
import { isInjectedContextText } from './dsh-events'
import type { Session, SessionEvent, SessionEventType } from './types'

/* ============================================================
   会话状态：sessions + 每会话事件流
   事实源在书案侧（IndexedDB 的 kv 存储），DSH 仅作执行引擎。
   ============================================================ */

const SESSIONS_KEY = 'sessions'
const eventsKey = (id: string) => `session:${id}:events`

function nid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

const NEW_TITLE = '新的对话'

export interface SessionApi {
  ready: boolean
  sessions: Session[]
  /** null = 草稿态（还没产生任何内容，列表里不出现） */
  activeId: string | null
  active: Session | null
  /** 当前会话事件流（按 seq 升序）；草稿态为空 */
  events: SessionEvent[]
  /**
   * 当前会话 id（同步读 ref）。
   * 草稿态下 append() 会立刻建出会话并同步 ref，所以「先 append 再问 id」能拿到刚建的 id ——
   * M3 起每一轮都要把这个 id 作为 DSH 的 sessionId 发出去。
   */
  currentId(): string | null
  /** 回到草稿态：不再预先建空会话，等有内容时再落库 */
  startDraft(): void
  selectSession(id: string): void
  renameSession(id: string, title: string): void
  deleteSession(id: string): void
  append(type: SessionEventType, payload: Record<string, unknown>): SessionEvent
  updateProposal(proposalId: string, status: 'applied' | 'ignored', summary?: string): void
  clearEvents(): void
}

const SessionContext = createContext<SessionApi | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [sessions, setSessions] = useState<Session[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [eventsBySession, setEventsBySession] = useState<Record<string, SessionEvent[]>>({})
  const booted = useRef(false)
  const dataRef = useRef({ sessions, eventsBySession })
  dataRef.current = { sessions, eventsBySession }
  const mutations = useRef(0)
  /**
   * activeId 的同步镜像：
   * 一次交互里可能连续 append 多条事件（user.message → tool.call → assistant.message），
   * 而 state 要等下一次渲染才更新，闭包里读 state 会把它们都当成「新会话」各建一个。
   * 因此凡是回调里要判断「当前有没有会话」的地方，一律读 ref。
   */
  const activeIdRef = useRef<string | null>(null)

  const goActive = useCallback((id: string | null) => {
    activeIdRef.current = id
    setActiveId(id)
  }, [])

  // 启动：读会话列表（并清掉历史遗留的空会话），没有就直接进草稿态
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    void (async () => {
      const stored = (await loadKey<Session[]>(SESSIONS_KEY)) ?? []
      const kept: Session[] = []
      const loadedEvents: Record<string, SessionEvent[]> = {}
      for (const s of stored) {
        const evs = (await loadKey<SessionEvent[]>(eventsKey(s.id))) ?? []
        if (evs.length === 0 && !isDesktop()) {
          // 空会话（旧版本会预先创建）不留痕：连事件键一起清掉
          void deleteKey(eventsKey(s.id))
          continue
        }
        kept.push(s)
        loadedEvents[s.id] = evs
      }
      setSessions(kept)
      setEventsBySession(loadedEvents)
      goActive(kept[0]?.id ?? null)
      if (kept.length !== stored.length) void saveKey(SESSIONS_KEY, kept)
      setReady(true)
    })()
  }, [goActive])

  // 会话列表落库
  useEffect(() => {
    if (!ready) return
    const t = window.setTimeout(() => void saveKey(SESSIONS_KEY, sessions), 150)
    return () => window.clearTimeout(t)
  }, [ready, sessions])

  // 按需加载事件。顺带做一次一次性清理：M3 早期把 DSH 注入的上下文（AGENTS.md /
  // 运行时上下文）当成了用户消息落库，旧事件没留 source.kind，只能按内容特征认
  // （判据与来龙去脉见 dsh-events.ts 的「历史遗留」一节）。
  useEffect(() => {
    if (!activeId || eventsBySession[activeId]) return
    void (async () => {
      const raw = (await loadKey<SessionEvent[]>(eventsKey(activeId))) ?? []
      const evs = raw.filter(
        (e) => !(e.type === 'user.message' && isInjectedContextText(String(e.payload.text ?? ''))),
      )
      // 这里是新的数组，下面的落库 effect 会把清理结果写回，所以清理只发生一次
      setEventsBySession((prev) => ({ ...prev, [activeId]: evs }))
      // 会话名取首条 user.message；当年若被注入事件抢到了，用第一条真正属于用户的消息改写
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== activeId || !isInjectedContextText(s.title)) return s
          const first = evs.find((e) => e.type === 'user.message' && String(e.payload.text ?? '').trim())
          return { ...s, title: first ? String(first.payload.text).trim().slice(0, 18) : NEW_TITLE }
        }),
      )
    })()
  }, [activeId, eventsBySession])

  // 事件流落库
  useEffect(() => {
    if (!ready || !activeId) return
    const evs = eventsBySession[activeId]
    if (!evs) return
    const t = window.setTimeout(() => void saveKey(eventsKey(activeId), evs), 200)
    return () => window.clearTimeout(t)
  }, [ready, activeId, eventsBySession])

  const events = useMemo(
    () => (activeId ? (eventsBySession[activeId] ?? []) : []),
    [activeId, eventsBySession],
  )

  useEffect(() => {
    if (!ready || !isDesktop()) return
    const flush = async () => {
      const snapshot = dataRef.current
      if (!await saveKey(SESSIONS_KEY, snapshot.sessions)) throw new Error('会话列表尚未保存')
      for (const [id, list] of Object.entries(snapshot.eventsBySession)) {
        if (!await saveKey(eventsKey(id), list)) throw new Error('对话事件尚未保存')
      }
    }
    const unregister = registerStorageFlusher(flush)
    let refreshing = false, active = true, refreshAgain = false
    const refresh = () => {
      if (refreshing) { refreshAgain = true; return }
      refreshing = true
      void (async () => {
        do {
          refreshAgain = false
          const before = dataRef.current, generation = mutations.current
          await flush()
          if (!active) return
          if (dataRef.current !== before || mutations.current !== generation) { refreshAgain = true; continue }
          const entries = await readStorageEntries([SESSIONS_KEY])
          const stored = (entries[SESSIONS_KEY].value as Session[] | null) ?? []
          Object.assign(entries, await readStorageEntries(stored.map((item) => eventsKey(item.id))))
          if (!active) return
          if (dataRef.current !== before || mutations.current !== generation) { refreshAgain = true; continue }
          const loaded: Record<string, SessionEvent[]> = {}
          for (const item of stored) loaded[item.id] = (entries[eventsKey(item.id)].value as SessionEvent[] | null) ?? []
          adoptStorageEntries(entries)
          dataRef.current = { sessions: stored, eventsBySession: loaded }
          setSessions(stored)
          setEventsBySession(loaded)
          if (activeIdRef.current && !stored.some((item) => item.id === activeIdRef.current)) goActive(null)
        } while (active && refreshAgain)
      })().catch((error: Error) => { if (active) window.dispatchEvent(new CustomEvent('shuan-storage-error', { detail: error.message })) }).finally(() => { refreshing = false })
    }
    window.addEventListener('shuan-storage-remote', refresh)
    return () => { active = false; unregister(); window.removeEventListener('shuan-storage-remote', refresh) }
  }, [ready, goActive])

  const append = useCallback(
    (type: SessionEventType, payload: Record<string, unknown>): SessionEvent => {
      mutations.current++
      // 关键：只有真的要写入事件时才会创建会话 —— 空对话不会出现在历史里
      const isNew = activeIdRef.current === null
      const sid = activeIdRef.current ?? nid('s')
      if (isNew) {
        const now = Date.now()
        const title =
          type === 'user.message' && typeof payload.text === 'string'
            ? String(payload.text).trim().slice(0, 18) || NEW_TITLE
            : NEW_TITLE
        const created: Session = { id: sid, title, createdAt: now }
        // 先落 ref：同一批里的后续 append 会直接写进这个新会话
        goActive(sid)
        setSessions((prev) => [created, ...prev])
      }
      const ev: SessionEvent = {
        id: nid('e'),
        seq: 0,
        ts: Date.now(),
        type,
        payload,
      }
      setEventsBySession((prev) => {
        const list = prev[sid] ?? []
        ev.seq = list.length + 1
        return { ...prev, [sid]: [...list, ev] }
      })
      // 首条事件不是 user.message 时，会话名先落占位，等用户说话再补真正的标题
      if (type === 'user.message' && typeof payload.text === 'string' && payload.text.trim()) {
        const title = String(payload.text).trim().slice(0, 18)
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sid && (!s.title || s.title === NEW_TITLE) ? { ...s, title } : s,
          ),
        )
      }
      return ev
    },
    [goActive],
  )

  const updateProposal = useCallback(
    (proposalId: string, status: 'applied' | 'ignored', summary?: string) => {
      mutations.current++
      const sid = activeIdRef.current
      if (!sid) return
      setEventsBySession((prev) => {
        const list = prev[sid] ?? []
        const marked = list.map((e) =>
          e.type === 'proposal.create' && e.payload.proposalId === proposalId
            ? { ...e, payload: { ...e.payload, status, summary } }
            : e,
        )
        const ev: SessionEvent = {
          id: nid('e'),
          seq: list.length + 1,
          ts: Date.now(),
          type: 'proposal.resolve',
          payload: { proposalId, status, summary },
        }
        return { ...prev, [sid]: [...marked, ev] }
      })
    },
    [],
  )

  const api = useMemo<SessionApi>(() => {
    const active = sessions.find((s) => s.id === activeId) ?? null
    return {
      ready,
      sessions,
      activeId,
      active,
      events,
      selectSession: goActive,
      currentId: () => activeIdRef.current,
      renameSession: (id, title) => {
        mutations.current++
        setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title } : s)))
      },
      deleteSession: (id) => {
        mutations.current++
        setSessions((prev) => {
          const next = prev.filter((s) => s.id !== id)
          if (activeIdRef.current === id) goActive(next[0]?.id ?? null)
          return next
        })
        setEventsBySession((prev) => {
          const next = { ...prev }
          delete next[id]
          return next
        })
        void deleteKey(eventsKey(id))
      },
      startDraft: () => {
        goActive(null)
      },
      append,
      updateProposal,
      clearEvents: () => {
        mutations.current++
        const sid = activeIdRef.current
        if (!sid) return
        setEventsBySession((prev) => ({ ...prev, [sid]: [] }))
        void saveKey(eventsKey(sid), [])
      },
    }
  }, [
    ready,
    sessions,
    activeId,
    events,
    append,
    updateProposal,
    goActive,
  ])

  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession 必须在 <SessionProvider> 内使用')
  return ctx
}

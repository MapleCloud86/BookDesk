import { canConfigure, isWeb } from '@/platform/access'
import { AccountControl } from './AccessGate'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  BookOpen,
  Menu,
  NotebookPen,
  Package,
  Settings,
  SquarePen,
  Trash2,
  Wand2,
} from 'lucide-react'
import { getRunningSessionId, subscribeRunning, useSession } from '@/modules/chat'
import { useInspectBookIds, useLibraryActions } from '@/modules/library'
import { Inspector } from '@/modules/library'
import { navigate } from '@/platform/router'
import { checkDshHealth } from '@/modules/agent'
import { ConversationPane } from '@/modules/chat'
import { cn } from '@/platform/utils'
import s from './shell.module.css'
import { useRenderProbe } from '@/platform/dev-profiler'
import { ConfirmDialog } from '@/platform/ui/confirm-dialog'

/* ============================================================
   壳层：左侧列表（对话 / 图书馆 / 笔记 / 插件 / Skill）
   右侧是一页主界面，展示左栏当前选中项的主体内容。
   ============================================================ */

export type ShellSection =
  | 'chat'
  | 'library'
  | 'notes'
  | 'plugins'
  | 'skills'
  | 'settings'

const ACTIVE_LABEL: Record<ShellSection, string> = {
  chat: '对话',
  library: '图书馆',
  notes: '笔记',
  plugins: '插件',
  skills: 'Skills',
  settings: '设置',
}

function Logo() {
  return (
    <svg width="18" height="18" viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="currentColor" opacity="0.12" />
      <path d="M20 14v30a6 6 0 0 0 6 6h18" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <path d="M38 14v30a6 6 0 0 1-6 6h-12" fill="none" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" />
      <circle cx="47" cy="47" r="5" fill="var(--accent)" />
    </svg>
  )
}

/** 主功能区：图标 + 文字，扁平一层 */
const MAIN_ITEMS: { section: ShellSection; label: string; icon: ReactNode; hash: string }[] = [
  { section: 'library', label: '图书馆', icon: <BookOpen className="size-4" />, hash: '#/library' },
  { section: 'notes', label: '笔记', icon: <NotebookPen className="size-4" />, hash: '#/notes' },
  { section: 'plugins', label: '插件', icon: <Package className="size-4" />, hash: '#/plugins' },
  { section: 'skills', label: 'Skills', icon: <Wand2 className="size-4" />, hash: '#/skills' },
]

function Rail({
  active,
  onNavigate,
  dshOk,
}: {
  active: ShellSection
  onNavigate: () => void
  dshOk: boolean
}) {
  const session = useSession()
  /** 哪个会话在跑：只用于列表里的运行指示（运行状态活在模块级，见 bridge-state） */
  const runningSessionId = useSyncExternalStore(subscribeRunning, getRunningSessionId)
  /** 待确认删除的会话：非空即打开确认框（删对话不进系统弹窗） */
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null)

  const go = (hash: string) => {
    onNavigate()
    navigate(hash)
  }

  return (
    <aside className={s.rail}>
      <div className={s.railBrand}>
        <span className={s.railLogo}>
          <Logo />
        </span>
        <span className={s.railName}>书案</span>
        <span className={s.railTag}>阅读工作台</span>
      </div>

      <div className={s.railScroll}>
        {/* 主功能区 */}
        <div className={s.railMain}>
          <button
            className={cn(s.railItem, s.railAction)}
            onClick={() => {
              // 不预先创建空会话：进入草稿态，等真正产生内容时再落库
              session.startDraft()
              go('#/')
            }}
          >
            <SquarePen className="size-4" />
            <span className={s.railItemLabel}>新对话</span>
          </button>

          {MAIN_ITEMS.map((it) => (
            <button
              key={it.section}
              className={cn(s.railItem, active === it.section && s.railItemActive)}
              onClick={() => go(it.hash)}
            >
              {it.icon}
              <span className={s.railItemLabel}>{it.label}</span>
            </button>
          ))}
        </div>

        {/* 历史对话 */}
        <div className={s.railHistory}>
          <div className={s.railHistoryTitle}>
            历史对话
            <span>{session.sessions.length}</span>
          </div>
          {session.sessions.length === 0 && <div className={s.railEmpty}>还没有对话</div>}
          {session.sessions.map((sess) => {
            const running = sess.id === runningSessionId
            return (
              <button
                key={sess.id}
                className={cn(
                  s.railItem,
                  s.railItemTight,
                  active === 'chat' && sess.id === session.activeId && s.railItemActive,
                )}
                onClick={() => {
                  session.selectSession(sess.id)
                  go('#/')
                }}
                title={running ? `${sess.title}（运行中）` : sess.title}
              >
                {/* 运行中：DSH 同款脉冲点（8px 圆点 · 1s ease-in-out 交替淡入淡出） */}
                {running && <span className={s.railDot} aria-hidden />}
                <span className={cn(s.railItemLabel, running && s.railItemLabelRunning)}>
                  {sess.title}
                </span>
                <span
                  className={s.railX}
                  role="button"
                  tabIndex={0}
                  aria-label={`删除会话 ${sess.title}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    // 二次确认走 shadcn Dialog（见文件末尾），不再用系统弹窗
                    setPendingDelete({ id: sess.id, title: sess.title })
                  }}
                >
                  <Trash2 className="size-3" />
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={`删除对话「${pendingDelete?.title ?? ''}」？`}
        description="该对话的事件流会一并删除，此操作不可撤销。"
        confirmLabel="删除"
        destructive
        onConfirm={() => {
          if (!pendingDelete) return
          session.deleteSession(pendingDelete.id)
          toast('会话已删除')
        }}
      />

      <div className={s.railFoot}>
        <span className={cn(s.statusDot, dshOk ? s.statusOn : s.statusOff)} />
        <span className={s.railFootText}>{dshOk ? 'DeepSeek Harness' : isWeb() ? 'AI 暂不可用' : '示例驱动 · 未连接'}</span>
        {canConfigure() && <button
          className={cn(s.footBtn, active === 'settings' && s.footBtnActive)}
          aria-label="设置"
          title="设置"
          onClick={() => go('#/settings')}
        >
          <Settings className="size-4" />
          设置
        </button>}
      </div>
      <AccountControl />
    </aside>
  )
}

/** 全局唯一的书籍属性栏：对话引用与图书馆选择共用 */
function InspectPane({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  return (
    <aside className={s.inspectPane} aria-label="书籍属性">
      <Inspector bookIds={ids} onClose={onClose} />
    </aside>
  )
}

export function AgentShell({
  active,
  children,
  pendingPrompt,
  onPendingConsumed,
}: {
  active: ShellSection
  children: ReactNode
  /** 待注入对话输入框的技能指令（由外层持有，跨页不丢） */
  pendingPrompt: string | null
  onPendingConsumed: () => void
}) {
  useRenderProbe('agentShell')
  const [dshOk, setDshOk] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const inspectIds = useInspectBookIds()
  const { dispatch: libDispatch } = useLibraryActions()

  useEffect(() => {
    void checkDshHealth().then((h) => setDshOk(h.ok))
    const t = window.setInterval(() => void checkDshHealth().then((h) => setDshOk(h.ok)), 20000)
    return () => window.clearInterval(t)
  }, [])

  return (
    <div className={cn(s.shell, railOpen && s.shellRailOpen)}>
      {/* 窄屏：左栏收成抽屉，用一个顶部条唤出 */}
      <header className={s.narrowBar}>
        <button className={s.narrowBtn} onClick={() => setRailOpen(true)} aria-label="打开侧栏">
          <Menu className="size-4" />
          书案
        </button>
        <span className={s.narrowTitle}>{ACTIVE_LABEL[active]}</span>
        <span className={cn(s.statusDot, dshOk ? s.statusOn : s.statusOff)} />
      </header>

      <div className={s.railWrap}>
        <Rail active={active} onNavigate={() => setRailOpen(false)} dshOk={dshOk} />
      </div>

      <main className={s.main}>
        {active === 'chat' ? (
          <div className={cn(s.pageArea, 'anim-page')}>
            <ConversationPane pendingPrompt={pendingPrompt} onPendingConsumed={onPendingConsumed} />
          </div>
        ) : (
          <div key={active} className={cn(s.pageArea, 'anim-page')}>
            {children}
          </div>
        )}
      </main>

      {/* 书籍属性栏固定在壳层最右侧 */}
      {inspectIds.length > 0 && (
        <InspectPane
          ids={inspectIds}
          onClose={() => libDispatch({ type: 'inspect-book', id: null })}
        />
      )}

      {railOpen && <div className={s.scrim} onClick={() => setRailOpen(false)} aria-hidden />}
    </div>
  )
}

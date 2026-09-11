import { useWorkbench } from '@/modules/reading/state'
import { navigate } from '@/platform/router'
import {
  IconLayers,
  IconMoon,
  IconPanelLeft,
  IconPanelRight,
  IconSearch,
  IconSun,
} from '@/platform/ui/icons'
import s from './TopBar.module.css'

function Logo() {
  return (
    <svg width="20" height="20" viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="currentColor" opacity="0.12" />
      <path
        d="M20 14v30a6 6 0 0 0 6 6h18"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d="M38 14v30a6 6 0 0 1-6 6h-12"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx="47" cy="47" r="5" fill="var(--accent)" />
    </svg>
  )
}

export function TopBar() {
  const { state, dispatch, activeDocument } = useWorkbench()

  return (
    <header className={s.bar}>
      <div className={s.side}>
        <button
          className={s.iconBtn}
          onClick={() => dispatch({ type: 'toggle-left' })}
          title="目录"
          aria-label="切换目录"
        >
          <IconPanelLeft size={17} />
        </button>
        {/* 返回只有目录面板里那一个，这里只留身份标识，不重复给返回入口 */}
        <div className={s.brand}>
          <span className={s.logo}>
            <Logo />
          </span>
          <span className={s.brandName}>书案</span>
          <span className={s.brandTag}>阅读工作台</span>
        </div>
      </div>

      <div className={s.center}>
        {activeDocument ? (
          <span className={s.docTitle}>{activeDocument.title}</span>
        ) : (
          <span className={s.docTitleMuted}>未打开文档</span>
        )}
      </div>

      <div className={s.side + ' ' + s.sideRight}>
        <button
          className={s.command}
          onClick={() => dispatch({ type: 'toggle-command', open: true })}
        >
          <IconSearch size={14} />
          <span className={s.commandLabel}>搜索或执行命令</span>
          <span className="kbd">⌘K</span>
        </button>
        <button
          className={s.iconBtn}
          onClick={() =>
            dispatch({ type: 'set-theme', theme: state.theme === 'paper' ? 'ink' : 'paper' })
          }
          title={state.theme === 'paper' ? '切换为墨色主题' : '切换为纸质主题'}
          aria-label="切换主题"
        >
          {state.theme === 'paper' ? <IconMoon size={17} /> : <IconSun size={17} />}
        </button>
        <button
          className={s.iconBtn}
          onClick={() => dispatch({ type: 'toggle-right' })}
          title="右侧面板"
          aria-label="切换右侧面板"
        >
          <IconPanelRight size={17} />
        </button>
        <button
          className={s.archBtn}
          onClick={() => navigate('#/architecture')}
          title="查看系统架构"
        >
          <IconLayers size={15} />
          <span className={s.archLabel}>架构</span>
        </button>
      </div>
    </header>
  )
}

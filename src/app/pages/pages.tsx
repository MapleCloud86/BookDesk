import { StorageTransfer } from '@/app/StorageTransfer'
import { SyncSettings } from '@/app/SyncSettings'
import { isDesktop } from '@/platform/desktop'
import { isWeb } from '@/platform/access'
import { useRef, useState } from 'react'
import { navigate } from '@/platform/router'
import { useLibraryActions, useLibrarySelector } from '@/modules/library'
import { useTheme } from '@/platform/theme'
import { useSession } from '@/modules/chat'
import { StewardSettingsForm, TrustSettings } from '@/modules/agent'
import { exportLibrary, importLibraryFile } from '@/modules/library'
import { getAllPanels, getAgents, getCommands, getReaderKinds } from '@/platform/registry'
import { getImporterFormats } from '@/modules/library'
import { BUILTIN_SKILLS } from '@/modules/agent'
import { TOOLS } from '@/modules/agent'
import { ACTION_SCOPE } from '@/modules/agent'
import { Button } from '@/platform/ui/button'
import { ConfirmDialog } from '@/platform/ui/confirm-dialog'
import { IconMoon, IconSun } from '@/platform/ui/icons'
import { Download, Merge, NotebookPen, Upload, Wand2 } from 'lucide-react'
import s from './pages.module.css'

/* ============================================================
   壳层右主区里的页面：笔记 / 插件 / Skill / 设置
   导航由壳层左栏统一承载，页面本身只渲染主体内容。
   ============================================================ */

function PageHeader({ title, sub, extra }: { title: string; sub?: string; extra?: React.ReactNode }) {
  return (
    <header className={s.head}>
      <div>
        <h1 className={s.title}>{title}</h1>
        {sub && <p className={s.sub}>{sub}</p>}
      </div>
      <div className={s.headExtra}>{extra}</div>
    </header>
  )
}

/* ---------------- 笔记（当前只做入口占位） ---------------- */

export function NotesPage() {
  const notes = useLibrarySelector((s) => s.annotations)
  const books = new Set(notes.map((n) => n.documentId)).size
  const latest = [...notes].sort((a, b) => b.createdAt - a.createdAt)[0]

  return (
    <div className={s.page}>
      <PageHeader title="笔记" sub="文章内的批注记录" />
      <div className={s.body}>
        <section className={s.placeholder}>
          <span className={s.phIcon}>
            <NotebookPen className="size-5" />
          </span>
          <h2 className={s.phTitle}>批注库建设中</h2>
          <p className={s.phText}>
            批注已随正文高亮记录在书案里：当前 <b>{notes.length}</b> 条，覆盖 <b>{books}</b> 本书。
            跨书检索、按书聚类与导出会在后续版本补齐。
          </p>
          <ul className={s.phList}>
            <li>阅读时划词 → 朱批 / 金色 / 结构蓝，批注即写入书库</li>
            <li>打开一本书的阅读页，右栏可查看本书批注</li>
            <li>在对话里可以让华安汇总、整理批注</li>
          </ul>
          {latest && (
            <p className={s.phQuote}>
              最近一条：{latest.quote.slice(0, 40)}
              {latest.quote.length > 40 ? '…' : ''}
            </p>
          )}
        </section>
      </div>
    </div>
  )
}

/* ---------------- 插件 ---------------- */

export function PluginsPage() {
  const readers = getReaderKinds().filter((k) => k !== 'fallback')
  const panels = getAllPanels()
  const agents = getAgents()
  const commands = getCommands()
  const formats = getImporterFormats()

  return (
    <div className={s.page}>
      <PageHeader
        title="插件"
        sub={`${readers.length} 阅读器 · ${panels.length} 面板 · ${agents.length} Agent · ${commands.length} 命令`}
      />
      <div className={s.body}>
        <section className={s.section}>
          <h2 className={s.sectionTitle}>阅读器</h2>
          <p className={s.sectionHint}>按内容 kind 插拔的正文渲染器（registerReader）。</p>
          <div className={s.chipRow}>
            {readers.map((k) => (
              <span key={k} className={s.chip}>
                {k}
              </span>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>面板</h2>
          <p className={s.sectionHint}>注册到左 / 右 / 底插槽的面板（registerPanel）。</p>
          <div className={s.table}>
            {panels.map((p) => (
              <div key={p.id} className={s.tableRow}>
                <span className={s.tableMain}>{p.name}</span>
                <span className={s.tableMeta}>插槽 {p.slot}</span>
                <span className={s.tableMeta}>顺序 {p.order ?? 0}</span>
                <span className={s.tableMono}>{p.id}</span>
              </div>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>Agent 与导入器</h2>
          <p className={s.sectionHint}>
            内容页（阅读工作台）的 Agent 面板已移除——主界面对话是工作台级的，阅读页只做阅读；
            AgentExtension 扩展点保留（registerAgent）。
          </p>
          <div className={s.table}>
            {agents.length === 0 && (
              <div className={s.tableRow}>
                <span className={s.tableMain}>尚未注册 Agent 扩展</span>
                <span className={s.tableMeta}>扩展点：AgentExtension.mount(hostEl, host)</span>
                <span className={s.tableMono}>registerAgent</span>
              </div>
            )}
            {agents.map((a) => (
              <div key={a.id} className={s.tableRow}>
                <span className={s.tableMain}>{a.name}</span>
                <span className={s.tableMeta}>AgentExtension.mount()</span>
                <span className={s.tableMono}>{a.id}</span>
              </div>
            ))}
            {formats.map((f) => (
              <div key={f} className={s.tableRow}>
                <span className={s.tableMain}>{f.toUpperCase()} 导入器</span>
                <span className={s.tableMeta}>registerImporter</span>
                <span className={s.tableMono}>{f}</span>
              </div>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>Agent 工具</h2>
          <p className={s.sectionHint}>
            华安可直接调用的只读工具（在书案侧执行，不写数据）：查书库、读正文分页、查批注与会话轨迹。
          </p>
          <div className={s.table}>
            {TOOLS.map((t) => (
              <div key={t.name} className={s.tableRow}>
                <span className={s.tableMain}>{t.name}</span>
                <span className={s.tableMeta}>{t.description.slice(0, 60)}…</span>
                <span className={s.tableMono}>read</span>
              </div>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>Agent 动作</h2>
          <p className={s.sectionHint}>
            结构化写操作：默认逐条确认（可切到自动应用），应用后仍给出一键撤销；删除类动作始终要确认（{Object.keys(ACTION_SCOPE).length} 种）。
          </p>
          <div className={s.chipRow}>
            {Object.entries(ACTION_SCOPE).map(([kind, scope]) => (
              <span
                key={kind}
                className={s.chip}
                title={scope === 'destructive' ? '需确认' : '可自动应用'}
                data-scope={scope}
              >
                {kind}
              </span>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>命令</h2>
          <div className={s.chipRow}>
            {commands.map((c) => (
              <span key={c.id} className={s.chip}>
                {c.title}
              </span>
            ))}
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>插件系统</h2>
          <p className={s.sectionHint}>
            插件以目录形式分发：目录里放一个 <code className={s.code}>plugin.json</code> 声明它提供哪些扩展点，
            书案启动时扫描目录并 <code className={s.code}>register*</code> 注册，卸载即反注册。
          </p>
          <div className={s.chipRow}>
            {['registerReader', 'registerPanel', 'registerCommand', 'registerAgent', 'registerImporter'].map(
              (api) => (
                <span key={api} className={s.chip}>
                  {api}
                </span>
              ),
            )}
          </div>
          <ul className={s.phList}>
            <li>本地目录插件加载（plugin.json 扫描 / 权限声明）— 计划中</li>
            <li>插件启用停用与卸载、扩展点占用冲突提示 — 计划中</li>
            <li>Skill 与插件同源：技能可由插件目录提供 — 计划中</li>
          </ul>
        </section>
      </div>
    </div>
  )
}

/* ---------------- Skill ---------------- */

export function SkillsPage({ onUse }: { onUse?: (prompt: string) => void }) {
  const session = useSession()
  const use = (prompt: string) => {
    onUse?.(prompt)
    navigate('#/')
  }

  return (
    <div className={s.page}>
      <PageHeader title="Skill" sub={`${BUILTIN_SKILLS.length} 个内置技能 · 点击即在对话里下达`} />
      <div className={s.body}>
        <section className={s.section}>
          <p className={s.sectionHint}>
            技能是一段预置指令：点「在对话里使用」会把指令注入当前会话的输入框（
            {session.active?.title ?? '新会话'}），确认后再发送。后续版本支持从插件目录加载自定义技能。
          </p>
          <div className={s.skillGrid}>
            {BUILTIN_SKILLS.map((sk) => (
              <article key={sk.id} className={s.skillCard}>
                <span className={s.skillIcon}>
                  <Wand2 className="size-4" />
                </span>
                <div className={s.skillMain}>
                  <div className={s.skillName}>{sk.name}</div>
                  <p className={s.skillDesc}>{sk.desc}</p>
                  <p className={s.skillPrompt}>{sk.prompt}</p>
                </div>
                <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => use(sk.prompt)}>
                  在对话里使用
                </Button>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

/* ---------------- 设置 ---------------- */

export function SettingsPage() {
  const { getState, dispatch } = useLibraryActions()
  const bookCount = useLibrarySelector((s) => s.books.length)
  const noteCount = useLibrarySelector((s) => s.annotations.length)
  const [theme, toggleTheme] = useTheme()
  const fileRef = useRef<HTMLInputElement>(null)
  const modeRef = useRef<'restore' | 'merge'>('restore')

  /** 待确认的恢复备份文件：restore 会替换整个书库，先确认再执行 */
  const [pendingRestore, setPendingRestore] = useState<File | null>(null)

  return (
    <div className={s.page}>
      <PageHeader title="设置" sub="Agent 运行时 · 数据 · 外观 · 开发者" />
      <div className={s.body}>
        <section className={s.section}>
          <h2 className={s.sectionTitle}>华安 · 能力与权限</h2>
          <p className={s.sectionHint}>
            华安可以调用 {TOOLS.length} 个只读工具（查书库、读正文分页、查批注与会话轨迹）并产出结构化动作；
            默认逐条确认、你点「应用」才落地（可切到自动应用），并保留一键撤销；删除类动作始终需要确认。
          </p>
          <TrustSettings />
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>华安 · Agent 运行时</h2>
          <p className={s.sectionHint}>
            独立运行一套 DeepSeek Harness：单独的 DSH 目录与 API Key，与全局 ~/.dsh 互不影响。
            未连接时华安回落到示例驱动。
          </p>
          <StewardSettingsForm />
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>数据</h2>
          <StorageTransfer />
          <SyncSettings />
          <p className={s.sectionHint}>
            {isDesktop() ? '数据保存在此 Mac。下方书库备份不含对话，完整迁移请使用上方入口。' : isWeb() ? '私人书库与对话保存在服务端。下方书库备份不含对话，完整迁移请使用上方入口。' : '数据保存在浏览器。下方书库备份不含对话，完整迁移请使用上方入口。'}
          </p>
          <div className={s.row}>
            <Button size="sm" className="gap-1.5" onClick={() => exportLibrary(getState())}>
              <Download className="size-4" />
              导出备份
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => {
                modeRef.current = 'restore'
                fileRef.current?.click()
              }}
            >
              <Upload className="size-4" />
              从备份恢复
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => {
                modeRef.current = 'merge'
                fileRef.current?.click()
              }}
            >
              <Merge className="size-4" />
              合并导入
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                if (modeRef.current === 'restore') setPendingRestore(f)
                else void importLibraryFile(f, 'merge', getState(), dispatch)
              }}
            />
            <ConfirmDialog
              open={pendingRestore !== null}
              onOpenChange={(open) => {
                if (!open) setPendingRestore(null)
              }}
              title="从备份恢复？"
              description={`将替换当前书库（共 ${getState().books.length} 本），此操作不可撤销。`}
              confirmLabel="恢复"
              destructive
              onConfirm={() => {
                const f = pendingRestore
                if (f) void importLibraryFile(f, 'restore', getState(), dispatch)
              }}
            />
          </div>
          <p className={s.sectionHint}>
            当前：{bookCount} 本书 · {noteCount} 条批注
          </p>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>外观</h2>
          <div className={s.row}>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={toggleTheme}>
              {theme === 'paper' ? <IconMoon className="size-4" /> : <IconSun className="size-4" />}
              切换为{theme === 'paper' ? '墨色' : '纸质'}主题
            </Button>
          </div>
        </section>

        <section className={s.section}>
          <h2 className={s.sectionTitle}>开发者</h2>
          <p className={s.sectionHint}>
            已注册扩展：{getReaderKinds().filter((k) => k !== 'fallback').length} 阅读器 ·{' '}
            {getAllPanels().length} 面板 · {getAgents().length} Agent · {getCommands().length} 命令。
            扩展点契约在 <code className={s.code}>src/core/types.ts</code>，注册表在{' '}
            <code className={s.code}>src/core/registry.ts</code>。
          </p>
          <div className={s.row}>
            <Button size="sm" variant="outline" onClick={() => navigate('#/architecture')}>
              查看系统架构
            </Button>
            <Button size="sm" variant="outline" onClick={() => navigate('#/plugins')}>
              查看插件清单
            </Button>
          </div>
        </section>
      </div>
    </div>
  )
}

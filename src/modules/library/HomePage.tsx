import { lazy, memo, Suspense, useRef, useState } from 'react'
import { Database, Download, Merge, TriangleAlert, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { selectVisible } from './selectors'
import {
  useLibraryActions,
  useLibrarySelector,
  useLibraryStats,
  useLibraryStatus,
  useSelectedBooks,
} from './store'
import { useTheme } from '@/platform/theme'
import { Toolbar as ToolbarBase } from './Toolbar'
import { Inspector as InspectorBase } from './Inspector'
import { ImportDialog as ImportDialogBase } from './ImportDialog'
import { TableView as TableViewBase, ListView as ListViewBase, CardView as CardViewBase } from './views'
import { Button } from '@/platform/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/platform/ui/dropdown-menu'
import { buildBackup } from './backup'
import { importLibraryFile } from './backupActions'
import { ConfirmDialog } from '@/platform/ui/confirm-dialog'
import { IconBook, IconMoon, IconSun } from '@/platform/ui/icons'
import s from './HomePage.module.css'
import { useRenderProbe } from '@/platform/dev-profiler'

// 3D 书架（three.js）按需加载，避免拖慢首页首屏
const ShelfView = lazy(() => import('./ShelfView').then((m) => ({ default: m.ShelfView })))

/* 重子组件一律 memo：它们各自通过细粒度 hooks 订阅自己需要的切片，
   父组件（首页）重渲染时不再连带它们重渲染。 */
const Toolbar = memo(ToolbarBase)
const Inspector = memo(InspectorBase)
const TableView = memo(TableViewBase)
const ListView = memo(ListViewBase)
const CardView = memo(CardViewBase)
const ImportDialog = memo(ImportDialogBase)

/* ============================================================
   首页 · 书籍管理（三列布局）
   左：分类　中：列表视图　右：属性（选中时显示）
   ============================================================ */

export function HomePage() {
  useRenderProbe('homePage')
  // 细粒度订阅：弹窗开关 / 选中态之类的变化不再牵动整页
  const { dispatch, getState } = useLibraryActions()
  const { persistError } = useLibraryStatus()
  const visibleCount = useLibrarySelector((s) => selectVisible(s).books.length)
  const selectedBooks = useSelectedBooks()
  const stats = useLibraryStats()
  const view = useLibrarySelector((s) => s.view)
  const [theme, toggleTheme] = useTheme()
  const fileRef = useRef<HTMLInputElement>(null)
  const modeRef = useRef<'restore' | 'merge'>('restore')
  /** 待确认的恢复备份文件：非空即弹出二次确认 */
  const [pendingRestore, setPendingRestore] = useState<File | null>(null)

  const exportBackup = () => {
    const live = getState()
    const backup = buildBackup({
      books: live.books,
      categories: live.categories,
      annotations: live.annotations,
      filters: live.filters,
      filterJoin: live.filterJoin,
      sort: live.sort,
      groupBy: live.groupBy,
      view: live.view,
    })
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    a.href = url
    a.download = `书案-备份-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('备份已导出', {
      description: `${live.books.length} 本书 · ${live.categories.length} 个分类`,
    })
  }

  /**
   * 备份导入：统一走 backupActions.importLibraryFile（此前这里重复实现了一份）。
   * restore 会替换整个书库，所以先收下文件、等用户在对话框里确认再解析执行。
   */
  const handleBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (modeRef.current === 'restore') {
      setPendingRestore(file)
      return
    }
    void importLibraryFile(file, 'merge', getState(), dispatch)
  }

  return (
    <div className={s.page}>
      <header className={s.top}>
        <div className={s.pageTitle}>
          <h1 className={s.h1}>图书馆</h1>
          <span className={s.pageSub}>共 {stats.total} 册</span>
        </div>

        <div className={s.stats}>
          <span>
            藏书 <b>{stats.total}</b>
          </span>
          <span className={s.statSep} />
          <span>
            读完 <b>{stats.read}</b>
          </span>
        </div>

        <div className={s.topRight}>
          {persistError && (
            <span className={s.warnChip} title={`${persistError}（导出备份可避免丢失）`}>
              <TriangleAlert className="size-3.5" />
              未保存
            </span>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 gap-1.5">
                <Database className="size-4" />
                数据
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={exportBackup}>
                <Download />
                导出备份
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  modeRef.current = 'restore'
                  fileRef.current?.click()
                }}
              >
                <Upload />
                从备份恢复
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  modeRef.current = 'merge'
                  fileRef.current?.click()
                }}
              >
                <Merge />
                合并导入
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={handleBackupFile}
          />
          <button className={s.topIcon} onClick={toggleTheme} title="切换主题">
            {theme === 'paper' ? <IconMoon size={17} /> : <IconSun size={17} />}
          </button>
        </div>
      </header>

      <div className={s.body}>
        <div className={s.center}>
          <Toolbar />
          <div className={s.viewport}>
            <div key={view} className={`${s.viewWrap} anim-view`}>
            {visibleCount === 0 ? (
              <div className={s.empty}>
                <IconBook size={30} className={s.emptyIcon} />
                <p className={s.emptyTitle}>
                  {stats.total === 0 ? '书库还是空的' : '没有符合条件的书籍'}
                </p>
                <p className={s.emptyHint}>
                  {stats.total === 0
                    ? '导入你的第一本 EPUB 或 PDF 开始阅读。'
                    : '试试调整搜索、筛选或分类条件。'}
                </p>
                {stats.total === 0 ? (
                  <Button onClick={() => dispatch({ type: 'toggle-import', open: true })}>
                    <Upload className="size-4" />
                    导入书籍
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    onClick={() => {
                      dispatch({ type: 'clear-filters' })
                    }}
                  >
                    清除筛选
                  </Button>
                )}
              </div>
            ) : view === 'shelf' ? (
              <Suspense fallback={<div className={s.shelfLoading}>正在搭书架…</div>}>
                <ShelfView />
              </Suspense>
            ) : view === 'table' ? (
              <TableView />
            ) : view === 'list' ? (
              <ListView />
            ) : (
              <CardView />
            )}
            </div>
          </div>
        </div>

        {selectedBooks.length > 0 && (
          <aside className={s.right}>
            <div className={s.rightHead}>
              属性
              <span className={s.tabBadge}>{selectedBooks.length}</span>
            </div>
            <div className={s.rightBody}>
              <Inspector />
            </div>
          </aside>
        )}
      </div>

      {/* 常驻挂载：开关由 ImportDialog 自己订阅，首页不因此重渲染 */}
      <ImportDialog />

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
          const file = pendingRestore
          if (file) void importLibraryFile(file, 'restore', getState(), dispatch)
        }}
      />
    </div>
  )
}

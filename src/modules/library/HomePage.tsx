import { lazy, Suspense, useRef } from 'react'
import { Database, Download, Merge, TriangleAlert, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { useLibrary } from './store'
import { useTheme } from '@/platform/theme'
import { Toolbar } from './Toolbar'
import { Inspector } from './Inspector'
import { ImportDialog } from './ImportDialog'
import { TableView, ListView, CardView } from './views'
import { Button } from '@/platform/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/platform/ui/dropdown-menu'
import { buildBackup, parseBackup } from './backup'
import { IconBook, IconMoon, IconSun } from '@/platform/ui/icons'
import s from './HomePage.module.css'

// 3D 书架（three.js）按需加载，避免拖慢首页首屏
const ShelfView = lazy(() => import('./ShelfView').then((m) => ({ default: m.ShelfView })))

/* ============================================================
   首页 · 书籍管理（三列布局）
   左：分类　中：列表视图　右：属性（选中时显示）
   ============================================================ */

export function HomePage() {
  const { state, visibleBooks, selectedBooks, stats, dispatch, persistError } = useLibrary()
  const [theme, toggleTheme] = useTheme()
  const fileRef = useRef<HTMLInputElement>(null)
  const modeRef = useRef<'restore' | 'merge'>('restore')

  const view = state.view

  const exportBackup = () => {
    const backup = buildBackup({
      books: state.books,
      categories: state.categories,
      annotations: state.annotations,
      filters: state.filters,
      filterJoin: state.filterJoin,
      sort: state.sort,
      groupBy: state.groupBy,
      view: state.view,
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
      description: `${state.books.length} 本书 · ${state.categories.length} 个分类`,
    })
  }

  const handleBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const parsed = parseBackup(await file.text())
    if (!parsed.ok) {
      toast.error('导入失败', { description: parsed.error })
      return
    }
    if (modeRef.current === 'restore') {
      if (!window.confirm(`从备份恢复将替换当前书库（共 ${state.books.length} 本），继续？`)) return
      dispatch({ type: 'hydrate', snapshot: parsed.snapshot })
      toast.success('已恢复备份', { description: `${parsed.snapshot.books.length} 本书已载入` })
    } else {
      const known = new Set(state.books.map((b) => b.id))
      const added = parsed.snapshot.books.filter((b) => !known.has(b.id))
      dispatch({
        type: 'merge-snapshot',
        books: parsed.snapshot.books,
        categories: parsed.snapshot.categories,
      })
      toast.success('合并完成', { description: `新增 ${added.length} 本` })
    }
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
            {visibleBooks.length === 0 ? (
              <div className={s.empty}>
                <IconBook size={30} className={s.emptyIcon} />
                <p className={s.emptyTitle}>
                  {state.books.length === 0 ? '书库还是空的' : '没有符合条件的书籍'}
                </p>
                <p className={s.emptyHint}>
                  {state.books.length === 0
                    ? '导入你的第一本 EPUB 或 PDF 开始阅读。'
                    : '试试调整搜索、筛选或分类条件。'}
                </p>
                {state.books.length === 0 ? (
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

      {state.importOpen && <ImportDialog />}
    </div>
  )
}

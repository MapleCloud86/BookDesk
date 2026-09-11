import { toast } from 'sonner'
import type { LibraryState } from './store'
import { buildBackup, parseBackup, stripFileUrl } from './backup'
import type { LibrarySnapshot } from './types'

/* ============================================================
   书库备份动作（首页「数据」菜单与设置页共用）
   ============================================================ */

function snapshotOf(state: LibraryState): LibrarySnapshot {
  return {
    books: state.books.map(stripFileUrl),
    categories: state.categories,
    annotations: state.annotations,
    filters: state.filters,
    filterJoin: state.filterJoin,
    sort: state.sort,
    groupBy: state.groupBy,
    view: state.view,
  }
}

export function exportLibrary(state: LibraryState): void {
  const backup = buildBackup(snapshotOf(state))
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
    description: `${state.books.length} 本书 · ${state.annotations.length} 条笔记 · ${state.categories.length} 个分类`,
  })
}

export interface ImportOutcome {
  ok: boolean
  error?: string
  added?: number
}

/** mode=restore 覆盖；mode=merge 仅补入新条目 */
export async function importLibraryFile(
  file: File,
  mode: 'restore' | 'merge',
  state: LibraryState,
  dispatch: React.Dispatch<import('./store').LibraryAction>,
): Promise<ImportOutcome> {
  const parsed = parseBackup(await file.text())
  if (!parsed.ok) {
    toast.error('导入失败', { description: parsed.error })
    return { ok: false, error: parsed.error }
  }
  if (mode === 'restore') {
    if (!window.confirm(`从备份恢复将替换当前书库（共 ${state.books.length} 本），继续？`)) {
      return { ok: false, error: '已取消' }
    }
    dispatch({ type: 'hydrate', snapshot: parsed.snapshot })
    toast.success('已恢复备份', { description: `${parsed.snapshot.books.length} 本书已载入` })
    return { ok: true, added: parsed.snapshot.books.length }
  }
  const known = new Set(state.books.map((b) => b.id))
  const added = parsed.snapshot.books.filter((b) => !known.has(b.id)).length
  dispatch({
    type: 'merge-snapshot',
    books: parsed.snapshot.books,
    categories: parsed.snapshot.categories,
  })
  toast.success('合并完成', { description: `新增 ${added} 本` })
  return { ok: true, added }
}

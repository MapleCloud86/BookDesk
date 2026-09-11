import type { Dispatch } from 'react'
import type { LibraryAction, LibraryState } from '@/modules/library'
import type { StewardAction } from './types'
import { navigate } from '@/platform/router'

/* ============================================================
   动作执行器：把 Agent 的动作落到书库 store（书案侧执行）
   同时算出「反向动作」，供一键撤销（自动应用模式下尤其重要）
   ============================================================ */

export interface AppliedAction {
  summary: string
  /** 反动作（撤销用）；无法反向时为 null */
  inverse: StewardAction | null
  /** 是否有实际改动 */
  changed: boolean
}

/** 模型可能编造 id：执行前一律过滤到书库真实存在的书 */
function existingIds(state: LibraryState, ids: string[]): string[] {
  const set = new Set(state.books.map((b) => b.id))
  return ids.filter((id) => set.has(id))
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

export function applyStewardAction(
  state: LibraryState,
  dispatch: Dispatch<LibraryAction>,
  action: StewardAction,
): AppliedAction {
  const noop = (summary: string, inverse: StewardAction | null = null): AppliedAction => ({
    summary,
    inverse,
    changed: false,
  })
  const done = (summary: string, inverse: StewardAction | null): AppliedAction => ({
    summary,
    inverse,
    changed: true,
  })

  switch (action.kind) {
    /* ---------------- 书籍字段 ---------------- */
    case 'tag-books': {
      const bookIds = existingIds(state, action.bookIds)
      const added: string[] = []
      for (const id of bookIds) {
        const book = state.books.find((b) => b.id === id)
        for (const tag of action.tags) {
          if (book && !book.tags.includes(tag)) {
            dispatch({ type: 'add-tag', id, tag })
            added.push(id)
          }
        }
      }
      if (added.length === 0) return noop('这些书已有相应标签')
      return done(`已为 ${new Set(added).size} 本书添加标签「${action.tags.join('、')}」`, {
        kind: 'untag-books',
        bookIds: [...new Set(added)],
        tags: action.tags,
      })
    }
    case 'untag-books': {
      const bookIds = existingIds(state, action.bookIds)
      const removed: string[] = []
      for (const id of bookIds) {
        const book = state.books.find((b) => b.id === id)
        if (!book) continue
        for (const tag of action.tags) {
          if (book.tags.includes(tag)) {
            dispatch({ type: 'remove-tag', id, tag })
            removed.push(id)
          }
        }
      }
      if (removed.length === 0) return noop('这些书没有相应标签')
      return done(`已为 ${new Set(removed).size} 本书移除标签「${action.tags.join('、')}」`, {
        kind: 'tag-books',
        bookIds: [...new Set(removed)],
        tags: action.tags,
      })
    }
    case 'create-category': {
      const name = action.name.trim()
      if (!name) return noop('分类名不能为空')
      const ids = existingIds(state, action.bookIds ?? [])
      const exists = state.categories.find((c) => c.name === name)
      if (exists) {
        const move = ids.filter((id) => state.books.find((b) => b.id === id)?.category !== exists.id)
        if (move.length === 0) return noop(`分类「${name}」已存在`)
        const before = move.map((id) => ({ bookId: id, categoryId: state.books.find((b) => b.id === id)!.category }))
        move.forEach((id) => dispatch({ type: 'set-book-category', id, category: exists.id }))
        return done(`分类「${name}」已存在，已将 ${move.length} 本归入`, {
          kind: 'set-categories',
          items: before,
        })
      }
      const id = `c-${Date.now()}`
      dispatch({ type: 'add-category', name, id })
      ids.forEach((bid) => dispatch({ type: 'set-book-category', id: bid, category: id }))
      return done(`已新建分类「${name}」${ids.length ? `并归入 ${ids.length} 本` : ''}`, null)
    }
    case 'set-categories': {
      const items = action.items.filter((i) => state.books.some((b) => b.id === i.bookId))
      if (items.length === 0) return noop('没有需要调整的书')
      items.forEach((i) => dispatch({ type: 'set-book-category', id: i.bookId, category: i.categoryId }))
      return done(`已逐本调整 ${items.length} 本书的分类`, null)
    }
    case 'set-category': {
      const bookIds = existingIds(state, action.bookIds)
      const cat = state.categories.find((c) => c.id === action.categoryId)
      if (!cat) return noop(`分类不存在：${action.categoryId}`)
      const applied = bookIds.filter((id) => state.books.find((b) => b.id === id)?.category !== cat.id)
      if (applied.length === 0) return noop(`这些书已在分类「${cat.name}」`)
      const before = applied.map((id) => ({
        id,
        category: state.books.find((b) => b.id === id)!.category,
      }))
      applied.forEach((id) => dispatch({ type: 'set-book-category', id, category: cat.id }))
      return done(`已将 ${applied.length} 本书归入分类「${cat.name}」`, {
        kind: 'set-categories',
        items: before.map((b) => ({ bookId: b.id, categoryId: b.category })),
      })
    }
    case 'set-rating': {
      const bookIds = existingIds(state, action.bookIds)
      const rating = Math.max(0, Math.min(5, Math.round(action.rating)))
      const changed = bookIds.filter((id) => state.books.find((b) => b.id === id)?.rating !== rating)
      if (changed.length === 0) return noop('评分没有变化')
      const prev = changed.map((id) => state.books.find((b) => b.id === id)?.rating ?? 0)
      changed.forEach((id) => dispatch({ type: 'set-rating', id, rating }))
      const uniform = prev.every((r) => r === prev[0])
      return done(`已将 ${changed.length} 本书评分设为 ${rating} 星`, uniform
        ? { kind: 'set-rating', bookIds: changed, rating: prev[0] }
        : null)
    }
    case 'set-progress': {
      const bookIds = existingIds(state, action.bookIds)
      const progress = clamp01(action.progress)
      const prev = bookIds.map((id) => ({ id, p: state.books.find((b) => b.id === id)?.progress ?? 0 }))
      bookIds.forEach((id) => dispatch({ type: 'set-progress', id, progress }))
      const uniform = prev.every((x) => x.p === prev[0]?.p)
      return done(
        `已设置 ${bookIds.length} 本书进度为 ${Math.round(progress * 100)}%`,
        uniform && prev[0] ? { kind: 'set-progress', bookIds, progress: prev[0].p } : null,
      )
    }

    /* ---------------- 批注 ---------------- */
    case 'add-note': {
      const book = state.books.find((b) => b.id === action.bookId)
      if (!book) return noop(`没有这本书：${action.bookId}`)
      const quote = action.quote.trim()
      if (!quote) return noop('批注摘录不能为空')
      const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
      dispatch({
        type: 'add-annotation',
        annotation: {
          id,
          documentId: action.bookId,
          blockId: '',
          quote,
          note: action.note ?? '',
          color: (action.color === 'gold' || action.color === 'structural' ? action.color : 'accent'),
          createdAt: Date.now(),
        },
      })
      return done(`已在《${book.title}》新增批注：${quote.slice(0, 30)}`, { kind: 'delete-note', noteId: id })
    }
    case 'update-note': {
      const note = state.annotations.find((a) => a.id === action.noteId)
      if (!note) return noop(`批注不存在：${action.noteId}`)
      dispatch({ type: 'update-annotation-note', id: note.id, note: action.note })
      return done('已更新批注笔记', { kind: 'update-note', noteId: note.id, note: note.note })
    }
    case 'delete-note': {
      const note = state.annotations.find((a) => a.id === action.noteId)
      if (!note) return noop(`批注不存在：${action.noteId}`)
      dispatch({ type: 'remove-annotation', id: note.id })
      return done(`已删除批注「${note.quote.slice(0, 24)}」`, {
        kind: 'add-note',
        bookId: note.documentId,
        quote: note.quote,
        note: note.note,
        color: note.color,
      })
    }

    /* ---------------- 删除书籍（危险） ---------------- */
    case 'delete-books': {
      const ids = existingIds(state, action.bookIds)
      if (ids.length === 0) return noop('没有可删除的书')
      dispatch({ type: 'delete-books', ids })
      // 书已删除，执行器无法在 store 里恢复完整对象；撤销需靠备份
      return done(`已删除 ${ids.length} 本书（不可撤销，建议先导出备份）`, null)
    }

    /* ---------------- 只读界面动作（不含跳转） ---------------- */
    case 'library.query': {
      dispatch({
        type: 'set-filters',
        filters: (action.filters ?? []).map((f, i) => ({ ...f, id: f.id || `agent-${Date.now()}-${i}` })),
      })
      if (action.join) dispatch({ type: 'set-filter-join', join: action.join })
      if (action.search !== undefined) dispatch({ type: 'set-search', q: action.search })
      if (action.sort?.length) dispatch({ type: 'set-sort', sort: action.sort })
      if (action.groupBy) dispatch({ type: 'set-group', group: action.groupBy })
      navigate('#/library')
      const n = action.filters?.length ?? 0
      return done(`已在图书馆应用查询（${n} 个条件）`, null)
    }
  }
}


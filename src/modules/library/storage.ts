import { loadKey, saveKey } from '@/platform/storage/kv'
import type { LibraryPrefs, LibrarySnapshot } from '@/modules/library/types'

/* ============================================================
   图书管理模块 · 存储
   键位属于本模块：library（大快照）/ library:prefs（浏览偏好）/
   library:shelf（3D 书架视角）+ 旧版 localStorage 迁移。
   ============================================================ */

const KEY = 'library'
/** 浏览偏好单独一个键：小、写得勤，不受大快照成败影响 */
const PREFS_KEY = 'library:prefs'
/** 3D 书架视角（相机轨道），同样是「上次看到哪儿」的一部分 */
const SHELF_KEY = 'library:shelf'
export const LEGACY_KEY = 'shuan.library.v1'

export async function loadLibrarySnapshot(): Promise<LibrarySnapshot | null> {
  return loadKey<LibrarySnapshot>(KEY)
}

export async function saveLibrarySnapshot(snap: LibrarySnapshot): Promise<boolean> {
  return saveKey(KEY, snap)
}

export async function loadLibraryPrefs(): Promise<LibraryPrefs | null> {
  return loadKey<LibraryPrefs>(PREFS_KEY)
}

export async function saveLibraryPrefs(prefs: LibraryPrefs): Promise<boolean> {
  return saveKey(PREFS_KEY, prefs)
}

/* ---------------- 3D 书架视角 ---------------- */

export interface ShelfCamera {
  theta: number
  phi: number
  radius: number
}

export async function loadShelfCamera(): Promise<ShelfCamera | null> {
  const c = await loadKey<ShelfCamera>(SHELF_KEY)
  if (!c || typeof c.theta !== 'number' || typeof c.phi !== 'number' || typeof c.radius !== 'number') {
    return null
  }
  return c
}

export async function saveShelfCamera(cam: ShelfCamera): Promise<boolean> {
  return saveKey(SHELF_KEY, cam)
}

/* ---------------- 旧版 localStorage 迁移 ---------------- */

/** 读取旧版 localStorage（首次升级用），读后调用方可清除 */
export function readLegacySnapshot(): LibrarySnapshot | null {
  try {
    const raw = localStorage.getItem(LEGACY_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<LibrarySnapshot>
    if (!Array.isArray(data.books)) return null
    return {
      books: data.books,
      categories: Array.isArray(data.categories) ? data.categories : [],
      annotations: [],
      // 查询条件缺失时由 store 的 migrateQuery 按旧字段（smartCategory/…）补齐
      filters: Array.isArray(data.filters) ? data.filters : undefined,
      filterJoin: data.filterJoin,
      sort: Array.isArray(data.sort) ? data.sort : undefined,
      groupBy: data.groupBy ?? 'none',
      view: data.view ?? 'card',
    }
  } catch {
    return null
  }
}

export function clearLegacySnapshot(): void {
  try {
    localStorage.removeItem(LEGACY_KEY)
  } catch {
    /* ignore */
  }
}

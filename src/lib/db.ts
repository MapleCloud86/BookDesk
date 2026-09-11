import { openDB, type IDBPDatabase } from 'idb'
import type { LibraryPrefs, LibrarySnapshot } from '@/library/types'

/* ============================================================
   书案 · 持久化存储层（IndexedDB）
   书库快照存在本地 IndexedDB：容量远大于 localStorage，可容纳
   书籍正文（blocks）与封面（data URL），并附旧版 localStorage 迁移。
   ============================================================ */

const DB_NAME = 'shuan-db'
const DB_VERSION = 1
const STORE = 'kv'
const KEY = 'library'
/** 浏览偏好单独一个键：小、写得勤，不受大快照成败影响 */
const PREFS_KEY = 'library:prefs'
/** 3D 书架视角（相机轨道），同样是「上次看到哪儿」的一部分 */
const SHELF_KEY = 'library:shelf'
export const LEGACY_KEY = 'shuan.library.v1'

let dbPromise: Promise<IDBPDatabase> | null = null

function open(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      },
    })
  }
  return dbPromise
}

/** 通用键值读写（同一 kv 存储，用于书库快照、会话、事件等） */
export async function loadKey<T>(key: string): Promise<T | null> {
  try {
    const db = await open()
    return ((await db.get(STORE, key)) as T) ?? null
  } catch {
    return null
  }
}

export async function saveKey(key: string, value: unknown): Promise<boolean> {
  try {
    const db = await open()
    await db.put(STORE, value, key)
    return true
  } catch {
    return false
  }
}

export async function deleteKey(key: string): Promise<boolean> {
  try {
    const db = await open()
    await db.delete(STORE, key)
    return true
  } catch {
    return false
  }
}

export async function loadLibrarySnapshot(): Promise<LibrarySnapshot | null> {
  return loadKey<LibrarySnapshot>(KEY)
}

export async function saveLibrarySnapshot(snap: LibrarySnapshot): Promise<boolean> {
  return saveKey(KEY, snap)
}

/* ---------------- 图书馆浏览偏好 ---------------- */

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

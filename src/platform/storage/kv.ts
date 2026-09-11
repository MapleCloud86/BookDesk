import { openDB, type IDBPDatabase } from 'idb'

/* ============================================================
   书案 · 通用键值存储（平台层）
   索引键位由各业务模块自己定义（见 modules/library/storage.ts、
   modules/chat/session/storage.ts）；本层不认识任何业务类型。
   ============================================================ */

const DB_NAME = 'shuan-db'
const DB_VERSION = 1
const STORE = 'kv'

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

/** 读一个键；失败或不存在返回 null（不抛错，调用方按「没有数据」处理） */
export async function loadKey<T>(key: string): Promise<T | null> {
  try {
    const db = await open()
    return ((await db.get(STORE, key)) as T) ?? null
  } catch {
    return null
  }
}

/** 写一个键；返回是否成功（配额不足等会返回 false，调用方据此提示用户） */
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

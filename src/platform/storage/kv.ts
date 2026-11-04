import { accessFetch, currentAccess, isWeb } from '@/platform/access'
import { openDB, type IDBPDatabase } from 'idb'
import { desktopApi } from '@/platform/desktop'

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
    dbPromise = openDB(isWeb() ? 'shuan-guest-db' : DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      },
    })
  }
  return dbPromise
}

/** 读一个键；失败或不存在返回 null（不抛错，调用方按「没有数据」处理） */
export async function loadKey<T>(key: string): Promise<T | null> {
  const desktop = desktopApi()
  if (desktop) {
    const entry = await desktop.storage.read(key)
    desktopRevisions.set(key, entry.revision)
    return entry.value as T | null
  }
  if (currentAccess().role === 'owner') return (remote.get(key)?.value as T) ?? null
  try {
    const db = await open()
    return ((await db.get(STORE, key)) as T) ?? null
  } catch {
    return null
  }
}

/** 写一个键；返回是否成功（配额不足等会返回 false，调用方据此提示用户） */
export async function saveKey(key: string, value: unknown): Promise<boolean> {
  if (desktopApi()) return saveDesktop(key, value)
  if (currentAccess().role === 'owner') return saveRemote(key, value)
  try {
    const db = await open()
    await db.put(STORE, value, key)
    return true
  } catch {
    return false
  }
}

export async function deleteKey(key: string): Promise<boolean> {
  if (desktopApi()) return saveDesktop(key, null)
  if (currentAccess().role === 'owner') return saveRemote(key, null)
  try {
    const db = await open()
    await db.delete(STORE, key)
    return true
  } catch {
    return false
  }
}


const drafts = new Map<string, unknown>()
const desktopRevisions = new Map<string, string>()
const desktopErrors = new Map<string, string>()
const flushers = new Set<() => Promise<void>>()
export function registerStorageFlusher(flush: () => Promise<void>): () => void {
  flushers.add(flush)
  return () => { flushers.delete(flush) }
}
export async function readStorageEntries(keys: string[]): Promise<Record<string, { value: unknown; revision: string }>> {
  const desktop = desktopApi()
  if (!desktop) throw new Error('此读取入口仅用于桌面同步')
  return Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await desktop.storage.read(key)])))
}
export function adoptStorageEntries(entries: Record<string, { revision: string }>): void {
  for (const [key, entry] of Object.entries(entries)) desktopRevisions.set(key, entry.revision)
}
function saveDesktop(key: string, value: unknown): Promise<boolean> {
  const copy = structuredClone(value)
  const task = pending.then(async () => {
    try {
      const desktop = desktopApi()!
      if (!desktopRevisions.has(key)) desktopRevisions.set(key, (await desktop.storage.read(key)).revision)
      const entry = await desktop.storage.write(key, copy, desktopRevisions.get(key))
      desktopRevisions.set(key, entry.revision)
      desktopErrors.delete(key)
      return true
    } catch (error) {
      desktopErrors.set(key, (error as Error).message)
      window.dispatchEvent(new CustomEvent('shuan-storage-error', { detail: (error as Error).message }))
      return false
    }
  })
  pending = task
  return task
}
const remote = new Map<string, { value: unknown; version: number }>()
let pending: Promise<unknown> = Promise.resolve()
let remoteError = ''
export async function prepareStorage(): Promise<void> {
  if (currentAccess().role !== 'owner') return
  const res = await accessFetch('/api/owner/snapshot')
  if (!res.ok) throw new Error('私人书库读取失败，请重试；未改动已有数据')
  const snapshot = await res.json() as Record<string, { value: unknown; version: number }>
  remote.clear()
  for (const [key, entry] of Object.entries(snapshot)) remote.set(key, entry)
}
function saveRemote(key: string, value: unknown): Promise<boolean> {
  // 同页依次写入，跨页用服务端版本拒绝静默覆盖。
  const copy = structuredClone(value)
  drafts.set(key, copy)
  const task = pending.then(async () => {
    try {
      if (remoteError) return false
      const version = remote.get(key)?.version ?? 0
      const res = await accessFetch(`/api/owner/kv?key=${encodeURIComponent(key)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: copy, version }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '服务端保存失败')
      remote.set(key, { value: copy, version: data.version })
      return true
    } catch (error) {
      remoteError = `${String((error as Error).message)}。请先导出当前数据，再刷新重试。`
      window.dispatchEvent(new CustomEvent('shuan-storage-error', { detail: remoteError }))
      return false
    }
  })
  pending = task
  return task
}
export async function flushStorage(): Promise<void> {
  for (const flush of flushers) await flush()
  await pending
  if (desktopErrors.size) throw new Error([...desktopErrors.values()].join('；'))
  if (remoteError) throw new Error(remoteError)
}

export async function exportStorage(): Promise<Record<string, unknown>> {
  await pending
  if (desktopApi()) return desktopApi()!.storage.export()
  if (currentAccess().role === 'owner') return { ...Object.fromEntries([...remote].map(([key, entry]) => [key, entry.value])), ...Object.fromEntries(drafts) }
  const db = await open()
  const tx = db.transaction(STORE)
  const keys = await tx.store.getAllKeys()
  const values = await tx.store.getAll()
  await tx.done
  return Object.fromEntries(keys.map((key, index) => [String(key), values[index]]))
}

if (desktopApi()) {
  desktopApi()!.onChanged(() => { window.dispatchEvent(new Event('shuan-storage-remote')) })
  desktopApi()!.onRuntimeError((message) => { window.dispatchEvent(new CustomEvent('shuan-runtime-error', { detail: message })) })
  desktopApi()!.onPrepareClose((id) => {
    void flushStorage().then(() => desktopApi()!.finishClose(id)).catch((error: Error) => desktopApi()!.finishClose(id, error.message))
  })
}

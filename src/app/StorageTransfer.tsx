import { useState, type ChangeEvent } from 'react'
import { exportStorage, flushStorage } from '@/platform/storage/kv'
import { accessFetch, currentAccess } from '@/platform/access'
import { desktopApi, isDesktop } from '@/platform/desktop'
import s from './AccessGate.module.css'

export function StorageTransfer() {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function download() {
    setBusy(true)
    try {
      await new Promise((r) => setTimeout(r, 350))
      await flushStorage()
      const values = await exportStorage()
      const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'shuan-workspace', version: 1, values })], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url; a.download = `书案完整数据-${new Date().toISOString().slice(0, 10)}.json`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage('已导出书库、原文件与对话；旧版本未保存的 PDF 原文件需要重新导入。')
    } catch (e) { setMessage((e as Error).message) } finally { setBusy(false) }
  }
  async function migrate(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setBusy(true)
    try {
      await flushStorage()
      if (desktopApi()) {
        const backup = JSON.parse(await file.text()) as { app?: string; version?: number; values?: Record<string, unknown> }
        if (backup.app !== 'shuan-workspace' || backup.version !== 1 || !backup.values) throw new Error('请选择书案导出的完整数据备份')
        await desktopApi()!.storage.importEmpty(backup.values)
        window.location.reload()
        return
      }
      const res = await accessFetch('/api/owner/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: await file.text() })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      window.location.reload()
    } catch (error) { setMessage((error as Error).message); setBusy(false) }
    e.target.value = ''
  }
  return <section className={s.account}>
    <h3>完整数据迁移</h3>
    <p>{isDesktop() ? '导出书籍、原文件、批注与对话。首次使用可将浏览器版的完整备份导入空桌面书库。' : '导出书籍、批注和对话记录。在原本地书案导出后，可登录 Web 主人账号导入空的私人空间。'}</p>
    <button onClick={() => void download()} disabled={busy}>导出完整数据（含对话）</button>
    {currentAccess().role === 'owner' && <label>首次迁移到私人空间（已有数据时拒绝导入）<input type="file" accept="application/json,.json" disabled={busy} onChange={(e) => void migrate(e)} /></label>}
    {isDesktop() && <label>首次迁移到桌面书库（已有书籍或对话时拒绝导入）<input type="file" accept="application/json,.json" disabled={busy} onChange={(e) => void migrate(e)} /></label>}
    {message && <p role="status">{message}</p>}
  </section>
}

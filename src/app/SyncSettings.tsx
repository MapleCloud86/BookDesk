import { useEffect, useState } from 'react'
import { desktopApi, type DesktopSyncStatus } from '@/platform/desktop'
import { flushStorage } from '@/platform/storage/kv'
import { useLibrarySelector } from '@/modules/library'
import { Button } from '@/platform/ui/button'
import { ConfirmDialog } from '@/platform/ui/confirm-dialog'
import s from './SyncSettings.module.css'

export function SyncSettings() {
  const [status, setStatus] = useState<DesktopSyncStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replacement, setReplacement] = useState<{ key: string; value: string } | null>(null)
  const annotations = useLibrarySelector((state) => state.annotations)
  const api = desktopApi()
  useEffect(() => {
    if (!api) return
    let alive = true
    const refresh = () => { void api.sync.status().then((next) => { if (alive) setStatus(next) }).catch((reason: Error) => { if (alive) setError(reason.message) }) }
    refresh()
    const unsubscribe = api.onChanged(refresh)
    return () => { alive = false; unsubscribe() }
  }, [api])
  if (!api) return null
  async function operate(action: () => Promise<DesktopSyncStatus>) {
    setBusy(true); setError('')
    try { await flushStorage(); setStatus(await action()) }
    catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }
  return <section className={s.section} aria-label="iCloud 同步">
    <div className={s.heading}><h3>iCloud 同步</h3><span className={s.state} role="status" data-running={status?.state === 'syncing'}>{status?.message || '正在读取同步状态…'}</span></div>
    <p>将书籍、原文件、阅读位置、批注和对话同步到同一 Apple 账号的其他 Mac。关闭同步或断网后，仍可使用已保存的本机内容。</p>
    <div className={s.controls}>
      <label><input type="checkbox" checked={status?.enabled ?? false} disabled={busy || !status} onChange={(event) => { void operate(() => api!.sync.configure(event.target.checked)) }} />开启 iCloud 同步</label>
      <Button size="sm" variant="outline" disabled={busy || !status?.enabled || status.state === 'syncing'} onClick={() => { void operate(() => api!.sync.run()) }}>同步现在的数据</Button>
    </div>
    {status && <p className={s.meta}>待上传 {status.pending} 条修改{status.lastSyncedAt ? ` · 最近同步 ${new Date(status.lastSyncedAt).toLocaleString('zh-CN')}` : ''}</p>}
    {error && <p role="alert">{error}</p>}
    {(status?.conflicts ?? []).map((conflict) => <article key={conflict.key} className={s.conflict}>
      <h4>这条笔记在多台 Mac 上同时修改</h4>
      <blockquote>{annotations.find((item) => item.id === conflict.annotationId)?.quote || '批注笔记'}</blockquote>
      <p>所有版本已保留。请选择要继续使用的内容。</p>
      {conflict.versions.map((version) => <div key={version.id} className={s.version}><p>{version.value || '空笔记'}</p><Button size="sm" variant="outline" disabled={busy} onClick={() => setReplacement({ key: conflict.key, value: version.value })}>使用此版本</Button></div>)}
    </article>)}
    <ConfirmDialog open={replacement !== null} onOpenChange={(open) => { if (!open) setReplacement(null) }} title="替换这条笔记" description="将当前笔记替换为所选版本。其他版本保留在同步历史中，此操作不可直接撤销。" confirmLabel="替换笔记" destructive onConfirm={() => { if (replacement) void operate(() => api!.sync.resolve(replacement.key, replacement.value)) }} />
  </section>
}

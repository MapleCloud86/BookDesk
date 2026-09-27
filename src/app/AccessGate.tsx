import { useEffect, useState, type ReactNode, type FormEvent } from 'react'
import { currentAccess, isWeb, refreshAccess } from '@/platform/access'
import { exportStorage, flushStorage, prepareStorage } from '@/platform/storage/kv'
import s from './AccessGate.module.css'

export function AccessGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!isWeb())
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!isWeb()) return
    let alive = true
    void refreshAccess().then(prepareStorage).then(() => { if (alive) setReady(true) }).catch((e: Error) => { if (alive) setError(e.message) })
    const refresh = () => { void refreshAccess().catch(() => {}) }
    const channel = new BroadcastChannel('shuan-identity')
    channel.onmessage = () => window.location.reload()
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload() }
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', onShow)
    return () => { alive = false; channel.close(); window.removeEventListener('focus', refresh); window.removeEventListener('pageshow', onShow) }
  }, [attempt])
  useEffect(() => {
    const onError = (event: Event) => setError((event as CustomEvent<string>).detail)
    window.addEventListener('shuan-storage-error', onError)
    return () => window.removeEventListener('shuan-storage-error', onError)
  }, [])
  if (!ready) return <main className={s.gate}><h1>书案</h1><p>{error || '正在读取书库…'}</p>{error && <button onClick={() => { setError(''); retry(attempt + 1) }}>重试</button>}</main>
  return <>{error && <div className={s.error} role="alert">{error}</div>}{children}</>
}
export function AccountControl() {
  const [access, setAccess] = useState(currentAccess)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  useEffect(() => {
    const update = () => setAccess({ ...currentAccess() })
    window.addEventListener('shuan-access', update)
    return () => window.removeEventListener('shuan-access', update)
  }, [])
  if (!isWeb()) return null
  async function change(event?: FormEvent, backedUp = false) {
    event?.preventDefault()
    setBusy(true); setError('')
    try {
      // 等待原有短延迟持久化完成，再销毁身份与组件状态。
      await new Promise((resolve) => setTimeout(resolve, 350))
      if (!backedUp) {
        try { await flushStorage() } catch (e) { setSaveFailed(true); throw e }
      }
      const res = await fetch(access.role === 'owner' ? '/api/logout' : '/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      const channel = new BroadcastChannel('shuan-identity')
      channel.postMessage('changed'); channel.close()
      window.location.assign('/')
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  async function exportAndExit() {
    try {
      const values = await exportStorage()
      const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'shuan-workspace', version: 1, values })], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url; link.download = '书案未保存数据.json'; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      await change(undefined, true)
    } catch (e) { setError((e as Error).message) }
  }
  return <div className={s.account}>
    {busy && <div className={s.switching} role="status">正在切换身份…</div>}
    <span>{access.role === 'owner' ? '私人书库 · 对话不限次' : `游客 · 今日剩余 ${access.remaining ?? 10} 次`}</span>
    {access.role === 'guest' && <small>数据保存在此浏览器，清理网站数据会丢失。</small>}
    <button onClick={() => access.role === 'owner' ? void change() : setOpen(!open)} disabled={busy}>{access.role === 'owner' ? '退出账号' : '主人登录'}</button>
    {open && access.role === 'guest' && <form onSubmit={(e) => void change(e)}>
      <label>账号<input autoComplete="username" value={name} onChange={(e) => setName(e.target.value)} required /></label>
      <label>密码<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
      <button type="submit" disabled={busy}>{busy ? '正在登录…' : '登录'}</button>
      <button type="button" onClick={() => setOpen(false)}>取消</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {saveFailed && access.role === 'owner' && <button onClick={() => void exportAndExit()} disabled={busy}>导出未保存数据并退出</button>}
  </div>
}

/* CloudKit 只负责传输；本机事务接收成功后才推进游标、确认上传。 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

export class DesktopSync {
  constructor(store, transport, onChange = () => {}) {
    this.store = store; this.transport = transport; this.onChange = onChange
    this.current = { state: store.meta('sync-enabled') ? 'idle' : 'disabled', message: store.meta('sync-enabled') ? '等待同步' : 'iCloud 同步未开启' }
    this.inflight = null
    this.stopped = false
  }
  status() {
    return { ...this.current, enabled: this.store.meta('sync-enabled') === true, pending: this.store.pendingCounts().revisions, conflicts: this.store.conflicts(), lastSyncedAt: this.store.meta('last-synced-at') }
  }
  update(state, message) { this.current = { state, message }; this.onChange(this.status()) }
  async configure(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('同步开关无效')
    this.store.setMeta('sync-enabled', enabled)
    if (!enabled) this.transport.cancel?.()
    this.update(enabled ? 'idle' : 'disabled', enabled ? '等待同步' : 'iCloud 同步未开启；本机数据保留')
    return this.status()
  }
  run() {
    if (this.stopped || !this.store.meta('sync-enabled')) return Promise.resolve(this.status())
    if (this.inflight) return this.inflight
    this.inflight = this.perform().finally(() => { this.inflight = null })
    return this.inflight
  }
  async stop() {
    this.stopped = true
    this.transport.cancel?.()
    if (this.inflight) await this.inflight
  }
  async perform() {
    this.update('syncing', '正在同步…')
    try {
      const account = await this.transport.account()
      if (this.stopped || !this.store.meta('sync-enabled')) return this.status()
      if (!account.available || !account.accountId) { this.update('unavailable', account.message || 'iCloud 暂不可用；本机数据已保留'); return this.status() }
      const bound = this.store.meta('cloud-account')
      if (bound && bound !== account.accountId) { this.update('account-changed', 'Apple 账号已变化，已暂停同步；请切回原账号。本机数据保留。'); return this.status() }
      if (!bound) this.store.setMeta('cloud-account', account.accountId)
      const packet = this.store.pending()
      const result = await this.transport.exchange({ ...packet, state: this.store.meta('cloud-state'), accountId: account.accountId })
      if (result.accountId !== account.accountId) { this.update('account-changed', '同步期间 Apple 账号发生变化，未接收数据；请切回原账号。'); return this.status() }
      const savedIds = result.savedIds ?? [], savedAssets = result.savedAssets ?? []
      if (savedIds.some((id) => !packet.revisions.some((item) => item.id === id)) || savedAssets.some((id) => !packet.assets.some((item) => item.hash === id))) throw new Error('同步回执包含未提交的记录')
      // receive() validates attachments and stores the cursor in the same transaction.
      this.store.receive(result)
      this.store.acknowledge(savedIds, savedAssets)
      if (result.error) throw new Error(result.error)
      if (!this.store.meta('sync-enabled')) { this.update('disabled', 'iCloud 同步已停用；本机数据保留'); return this.status() }
      this.store.setMeta('last-synced-at', Date.now())
      const pending = this.store.pendingCounts()
      this.update('idle', pending.revisions || pending.assets ? '已同步部分数据，等待继续上传' : '已同步')
    } catch (error) {
      if (this.stopped) return this.status()
      if (!this.store.meta('sync-enabled')) this.update('disabled', 'iCloud 同步已停用；本机数据保留')
      else this.update('error', `${error.message}；本机数据与未上传记录已保留`)
    }
    return this.status()
  }
}

export function nativeTransport({ helper, container, root }) {
  const children = new Set()
  const invoke = (input) => new Promise((done, reject) => {
    if (!container || !existsSync(helper)) { done({ available: false, message: '此开发版本尚未配置 iCloud；可继续离线使用' }); return }
    const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    children.add(child)
    let output = '', diagnostic = '', settled = false
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : done(value) }
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish(new Error('iCloud 同步超时')) }, 120_000)
    child.stdout.on('data', (chunk) => { output += chunk; if (output.length > 256 * 1024 * 1024) { child.kill('SIGTERM'); finish(new Error('同步数据量超出单次处理限制')) } })
    child.stderr.on('data', (chunk) => { diagnostic = (diagnostic + chunk).slice(-2000) })
    child.on('error', (error) => finish(error))
    child.on('close', (code) => {
      children.delete(child)
      try {
        if (code !== 0) throw new Error(`iCloud 接入进程失败（${code}）：${diagnostic}`)
        const result = JSON.parse(output)
        if (result.fatal) throw new Error(result.message)
        finish(null, result)
      } catch (error) { finish(error) }
    })
    child.stdin.on('error', (error) => finish(error))
    child.stdin.end(JSON.stringify({ ...input, container, root }))
  })
  return { account: () => invoke({ command: 'account' }), exchange: (packet) => invoke({ command: 'sync', ...packet }), cancel: () => { for (const child of children) child.kill('SIGTERM') } }
}

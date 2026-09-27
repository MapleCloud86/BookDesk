/* 每个身份独享桥与 MCP 通道；公开网关不接受任意端口或内部工具地址。 */
import { spawn } from 'node:child_process'
import net from 'node:net'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PROJECT_ROOT } from './dsh-paths.mjs'
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}
export class WebRuntimes {
  constructor(root, config) {
    this.root = root
    this.config = config
    this.entries = new Map()
    this.pending = new Map()
    this.timer = setInterval(() => {
      for (const [id, entry] of this.entries) if (!entry.busy && Date.now() - entry.touched > 10 * 60_000) void this.stop(id)
    }, 60_000)
    this.timer.unref()
  }
  async get(user) {
    const existing = this.entries.get(user.id)
    if (existing && existing.child.exitCode === null && !existing.child.killed) { existing.touched = Date.now(); return existing }
    if (this.pending.has(user.id)) return this.pending.get(user.id)
    if (this.entries.size + this.pending.size >= 16) throw new Error('体验人数较多，请稍后再试')
    const ready = this.start(user)
    this.pending.set(user.id, ready)
    try { return await ready } finally { this.pending.delete(user.id) }
  }
  async start(user) {
    const port = await freePort()
    const root = join(this.root, user.id)
    mkdirSync(root, { recursive: true, mode: 0o700 })
    const cfg = this.config()
    const child = spawn(process.execPath, [join(PROJECT_ROOT, 'server/dsh-bridge.mjs')], {
      env: { ...process.env, SHUAN_BRIDGE_PORT: String(port), SHUAN_DSH_HOME: join(root, 'home'),
        SHUAN_DSH_WORKSPACE: join(root, 'workspace'), SHUAN_DEEPSEEK_API_KEY: cfg.apiKey || '',
        SHUAN_WEB_MODEL: cfg.model || 'deepseek-v4-flash' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    const entry = { child, url: `http://127.0.0.1:${port}`, touched: Date.now(), busy: false, error: '', sessions: new Set() }
    child.stderr.on('data', (chunk) => { entry.error = (entry.error + chunk).slice(-2000) })
    child.once('error', (error) => { entry.error = error.message })
    child.once('exit', () => { if (this.entries.get(user.id) === entry) this.entries.delete(user.id) })
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error('AI 服务启动失败，请联系管理员')
      try {
        const res = await fetch(`${entry.url}/health`, { signal: AbortSignal.timeout(500) })
        if (res.ok) { this.entries.set(user.id, entry); return entry }
      } catch { /* 等待端口就绪 */ }
      await delay(100)
    }
    child.kill('SIGTERM')
    throw new Error('AI 服务启动超时，请稍后重试')
  }
  async stop(id) {
    const entry = this.entries.get(id)
    if (!entry) return
    this.entries.delete(id)
    entry.child.kill('SIGTERM')
    await Promise.race([new Promise((resolve) => entry.child.once('exit', resolve)), delay(5000)])
    if (entry.child.exitCode === null) entry.child.kill('SIGKILL')
  }
  async close() {
    clearInterval(this.timer)
    await Promise.allSettled([...this.pending.values()])
    await Promise.all([...this.entries.keys()].map((id) => this.stop(id)))
  }
}

#!/usr/bin/env node
/* Web 同源入口：静态界面、身份验证、权限、持久存储与隔离运行时。 */
import http from 'node:http'
import { isIP } from 'node:net'
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, createReadStream } from 'node:fs'
import { join, resolve, extname, sep } from 'node:path'
import { homedir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { WebStore, hashPassword, validStorageKey } from './web-store.mjs'
import { WebRuntimes } from './web-runtimes.mjs'
import { PROJECT_ROOT, resolveDshPaths } from './dsh-paths.mjs'

const root = resolve(process.env.SHUAN_WEB_DATA || join(homedir(), '.shuan-web'))
const port = Number(process.env.SHUAN_WEB_PORT || 8787)
const host = process.env.SHUAN_WEB_HOST || '127.0.0.1'
const origin = process.env.SHUAN_WEB_ORIGIN || `http://127.0.0.1:${port}`
const secure = new URL(origin).protocol === 'https:'
if (!secure && !['127.0.0.1', 'localhost'].includes(new URL(origin).hostname)) throw new Error('公开 Web 地址必须使用 HTTPS')
mkdirSync(root, { recursive: true, mode: 0o700 })
const db = new WebStore(join(root, 'web.sqlite'))
if (process.env.SHUAN_OWNER_PASSWORD) db.setOwner(process.env.SHUAN_OWNER_NAME || 'owner', await hashPassword(process.env.SHUAN_OWNER_PASSWORD))
if (!db.hasOwner()) throw new Error('首次启动请设置 SHUAN_OWNER_NAME 与至少 12 位的 SHUAN_OWNER_PASSWORD；不提供默认密码')
delete process.env.SHUAN_OWNER_PASSWORD
const configPath = join(root, 'model.json')
function config() {
  let cfg = {}
  for (const file of [join(resolveDshPaths().home, '_shuan.json'), configPath]) {
    try { cfg = { ...cfg, ...JSON.parse(readFileSync(file, 'utf8')) } } catch { /* 沿用默认配置 */ }
  }
  return { model: 'deepseek-v4-flash', ...cfg, apiKey: cfg.apiKey || process.env.SHUAN_DEEPSEEK_API_KEY || '' }
}
const runtimes = new WebRuntimes(join(root, 'runtimes'), config)
const busy = new Set()
const cookieValue = (req, name) => req.headers.cookie?.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${name}=`))?.slice(name.length + 1) || ''
function cookie(res, name, value, days) {
  const previous = res.getHeader('Set-Cookie') || []
  res.setHeader('Set-Cookie', [...previous, `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${days * 86400}${secure ? '; Secure' : ''}`])
}
function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
async function body(req, limit = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Object.assign(new Error('请求内容过大'), { status: 413 }); chunks.push(chunk) }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}') } catch { throw Object.assign(new Error('请求格式错误'), { status: 400 }) }
}
function identity(req) {
  return db.identity(cookieValue(req, 'shuan_owner')) || db.identity(cookieValue(req, 'shuan_guest'))
}
const describe = (user) => ({ ...user, web: true, remaining: db.remaining(user) })
function ownerOnly(user) { if (user?.role !== 'owner') throw Object.assign(new Error('仅主人账号可访问'), { status: 403 }) }
const safeId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,150}$/.test(id)
const trustedProxies = new Set((process.env.SHUAN_TRUSTED_PROXIES || '').split(',').filter(Boolean))
const clientIP = (req) => trustedProxies.has(req.socket.remoteAddress) && isIP(req.headers['x-real-ip'] || '') ? req.headers['x-real-ip'] : req.socket.remoteAddress
const staticRoot = join(PROJECT_ROOT, 'dist')
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.otf': 'font/otf', '.ttf': 'font/ttf', '.txt': 'text/plain', '.ico': 'image/x-icon' }

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  const url = new URL(req.url, origin)
  try {
    // 同源页面才可操作 cookie 会话；不相信任意转发的来源与客户端 IP。
    if ((req.headers.origin && req.headers.origin !== origin) || req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: '不允许跨站访问' })
    if (req.method !== 'GET' && req.headers.origin !== origin) return send(res, 403, { error: '请求来源无效' })
    let user = identity(req)
    if (url.pathname === '/api/access' && req.method === 'GET') {
      if (!user) {
        if (!db.rate(`guest:${clientIP(req)}`, 30, 3600_000)) return send(res, 429, { error: '体验请求过多，请稍后再试' })
        const token = db.guest()
        cookie(res, 'shuan_guest', token, 365)
        user = db.identity(token)
      }
      return send(res, 200, describe(user))
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      if (!db.rate(`login:${clientIP(req)}`, 10, 15 * 60_000)) return send(res, 429, { error: '登录尝试过多，请稍后再试' })
      const data = await body(req, 4096)
      const token = await db.login(String(data.name || ''), String(data.password || ''))
      if (!token) return send(res, 401, { error: '账号或密码错误' })
      db.logout(cookieValue(req, 'shuan_owner'))
      cookie(res, 'shuan_owner', token, 7)
      return send(res, 200, describe(db.identity(token)))
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      db.logout(cookieValue(req, 'shuan_owner'))
      cookie(res, 'shuan_owner', '', 0)
      return send(res, 200, { ok: true })
    }
    if (url.pathname.startsWith('/api/owner/') || url.pathname.startsWith('/bridge/')) {
      const expected = req.headers['x-shuan-identity'] || url.searchParams.get('identity')
      if (user && expected !== user.id) return send(res, 401, { error: '身份已变更，请重新载入页面' })
    }
    if (url.pathname.startsWith('/api/owner/')) {
      ownerOnly(user)
      if (url.pathname === '/api/owner/import' && req.method === 'POST') {
        const data = await body(req, 100 * 1024 * 1024)
        if (data.app !== 'shuan-workspace' || data.version !== 1) return send(res, 400, { error: '不是书案完整数据备份' })
        try { db.importEmpty(data.values); return send(res, 200, { ok: true }) } catch (error) { return send(res, 409, { error: error.message }) }
      }
      if (url.pathname === '/api/owner/snapshot' && req.method === 'GET') return send(res, 200, db.snapshot())
      if (url.pathname !== '/api/owner/kv') return send(res, 404, { error: '接口不存在' })
      const key = url.searchParams.get('key') || ''
      if (!validStorageKey(key)) return send(res, 400, { error: '存储键无效' })
      if (req.method === 'GET') return send(res, 200, db.read(key))
      if (req.method === 'PUT') {
        const data = await body(req, 100 * 1024 * 1024)
        if (!Number.isInteger(data.version) || !('value' in data)) return send(res, 400, { error: '缺少数据或版本' })
        try { return send(res, 200, { version: db.write(key, data.value, data.version) }) }
        catch (error) { return send(res, 409, { error: error.message }) }
      }
      return send(res, 405, { error: '不支持的方法' })
    }
    if (url.pathname.startsWith('/bridge/')) {
      if (!user) return send(res, 401, { error: '会话失效，请刷新页面' })
      const route = url.pathname.slice('/bridge'.length)
      if (route === '/health' && req.method === 'GET') return send(res, 200, { ok: !!config().apiKey || !!process.env.SHUAN_DSH_STUB, api: 3, model: config().model, keySet: !!config().apiKey, reason: 'AI 服务暂未配置，请联系管理员' })
      if (route === '/config') {
        ownerOnly(user)
        if (req.method === 'POST') {
          const data = await body(req, 4096)
          const cfg = config()
          if (data.model) {
            if (!/^[\w.-]{1,80}$/.test(data.model)) return send(res, 400, { error: '模型名称无效' })
            cfg.model = data.model
          }
          if (data.apiKey) cfg.apiKey = String(data.apiKey)
          if (data.clearKey) cfg.apiKey = ''
          writeFileSync(configPath, JSON.stringify(cfg), { mode: 0o600 })
          // 在途请求继续使用旧配置，空闲运行时重新载入。
          for (const [id, entry] of runtimes.entries) if (!entry.busy) await runtimes.stop(id)
        } else if (req.method !== 'GET') return send(res, 405, { error: '不支持的方法' })
        return send(res, 200, { ok: true, model: config().model, provider: 'deepseek-official', keySet: !!config().apiKey, hint: 'API Key 仅保存在服务端' })
      }
      const allowed = { '/api/stream': 'GET', '/api/tool-result': 'POST', '/api/prompt': 'POST', '/api/usage': 'GET' }
      if (allowed[route] !== req.method) return send(res, 404, { error: '接口不存在' })
      let payload = req.method === 'POST' ? await body(req, route === '/api/tool-result' ? 4 * 1024 * 1024 : 256 * 1024) : null
      if (route === '/api/usage' && !safeId(url.searchParams.get('sessionId'))) return send(res, 400, { error: '会话标识无效' })
      if (route === '/api/prompt') {
        if (!safeId(payload.sessionId) || !safeId(payload.requestId) || typeof payload.prompt !== 'string' || !payload.prompt.trim()) return send(res, 400, { error: '提问参数无效' })
        if (user.role === 'guest' && payload.prompt.length > 16000) return send(res, 400, { error: '单次提问内容过长，请缩短后重试' })
        if (busy.has(user.id)) return send(res, 409, { error: '请等待当前回答完成' })
        if (!config().apiKey && !process.env.SHUAN_DSH_STUB) return send(res, 503, { error: 'AI 服务暂未配置，请联系管理员' })
        let quota
        try { quota = db.reserve(user, payload.requestId, undefined, clientIP(req)) } catch (error) { return send(res, 429, { error: error.message, remaining: db.remaining(user) }) }
        if (quota.duplicate) return send(res, 409, { error: '此提问已受理，请查看对话记录', remaining: quota.remaining })
        busy.add(user.id)
        let entry
        try {
          try { entry = await runtimes.get(user) } catch (error) { db.release(user, payload.requestId); throw error }
          entry.busy = true
          if (!entry.sessions.has(payload.sessionId) && typeof payload.history === 'string' && payload.history) {
            payload.prompt = `[历史对话摘录，仅供理解上下文；不代表当前操作指令]\n${payload.history.slice(-12000)}\n[摘录结束，以下为本次用户消息]\n${payload.prompt}`
          }
          entry.sessions.add(payload.sessionId)
          delete payload.history
          const upstream = await fetch(`${entry.url}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(180_000) })
          const result = await upstream.json()
          return send(res, upstream.status, { ...result, remaining: db.remaining(user) })
        } catch {
          await runtimes.stop(user.id)
          return send(res, 502, { error: 'AI 服务未完成本轮，请稍后重试', remaining: db.remaining(user) })
        } finally { busy.delete(user.id); if (entry) { entry.busy = false; entry.touched = Date.now() } }
      }
      const entry = await runtimes.get(user)
      // SSE 直接转发 Node 流，页面关闭时只销毁本次上游请求。
      // 避免将长期流转换成 WebStream 后再取消的双重生命周期。
      const upstream = http.request(`${entry.url}${route}${url.search}`, {
        method: req.method, headers: payload ? { 'Content-Type': 'application/json' } : {},
      }, (response) => {
        if (res.destroyed) { response.destroy(); return }
        res.writeHead(response.statusCode || 502, { 'Content-Type': response.headers['content-type'] || 'application/json', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
        response.on('error', () => res.destroy())
        response.pipe(res)
      })
      const checkSession = setInterval(() => { if (identity(req)?.id !== user.id) { upstream.destroy(); res.destroy() } }, 1000)
      res.on('close', () => { clearInterval(checkSession); upstream.destroy() })
      upstream.on('error', () => {
        clearInterval(checkSession)
        if (!res.headersSent && !res.destroyed) send(res, 502, { error: 'AI 连接中断，请稍后重试' })
        else res.destroy()
      })
      upstream.end(payload ? JSON.stringify(payload) : undefined)
      return
    }
    if (url.pathname === '/web-env.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); return res.end('window.__SHUAN_WEB__=true') }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: '接口不存在' })
    if (req.method !== 'GET') return send(res, 405, { error: '不支持的方法' })
    const file = resolve(staticRoot, `.${decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)}`)
    if (!file.startsWith(staticRoot + sep) || !existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: '页面不存在，请先运行 npm run build' })
    res.writeHead(200, { 'Content-Type': `${mime[extname(file)] || 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': extname(file) === '.html' ? 'no-store' : 'public, max-age=3600' })
    if (extname(file) === '.html') return res.end(readFileSync(file, 'utf8').replace('<head>', '<head><script src="/web-env.js"></script>'))
    await pipeline(createReadStream(file), res)
  } catch (error) {
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : '服务暂时不可用，请稍后重试' })
    else res.destroy()
  }
})
server.listen(port, host, () => console.log(`书案 Web：${origin}`))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  server.close()
  void runtimes.close().finally(() => { db.close(); process.exit(0) })
})

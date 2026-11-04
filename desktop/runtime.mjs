/* 桌面专用回环入口：只提供构建资源和本进程的桥，不接受任意转发目标。 */
import http from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, statSync, existsSync } from 'node:fs'
import { join, resolve, extname, sep } from 'node:path'
import { randomBytes } from 'node:crypto'

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.pdf': 'application/pdf' }
const delay = (ms) => new Promise((done) => setTimeout(done, ms))
export async function startDesktopRuntime({ root, appRoot, executable = process.execPath, stub = false, electron = false, onError = () => {} }) {
  const token = randomBytes(32).toString('hex')
  const env = { ...process.env, SHUAN_BRIDGE_PORT: '0', SHUAN_BRIDGE_TOKEN: token, SHUAN_DSH_HOME: join(root, 'agent', 'home'), SHUAN_DSH_WORKSPACE: join(root, 'agent', 'workspace'),
    SHUAN_DSH_BIN: join(appRoot, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), SHUAN_DSH_STUB: stub ? '1' : '', ...(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }
  // User's terminal Node overrides must not modify the packaged runtime.
  delete env.NODE_OPTIONS; delete env.NODE_PATH
  const child = spawn(executable, [join(appRoot, 'server/dsh-bridge.mjs')], { env, cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = '', stdout = '', bridgeUrl = '', stopping = false
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000) })
  child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-8000) })
  child.on('error', (error) => { stderr = error.message; onError(`AI 服务启动失败：${stderr}`) })
  child.on('exit', (code) => { if (!stopping) onError(`AI 服务已退出（${code}）：${stderr}`) })
  try {
    for (let i = 0; i < 150; i++) {
      const match = /SHUAN_BRIDGE_READY (\{[^\n]+\})/.exec(stdout)
      if (match) { bridgeUrl = `http://127.0.0.1:${JSON.parse(match[1]).port}`; break }
      if (child.exitCode !== null || child.pid === undefined) throw new Error(`AI 服务启动失败：${stderr}`)
      await delay(100)
    }
    if (!bridgeUrl) throw new Error(`AI 服务启动超时：${stderr || stdout}`)
  } catch (error) { stopping = true; child.kill('SIGTERM'); throw error }
  const dist = resolve(appRoot, 'dist')
  if (!existsSync(join(dist, 'index.html'))) { stopping = true; child.kill('SIGTERM'); throw new Error('缺少桌面前端资源，请执行 npm run build') }
  const streams = new Set()
  const server = http.createServer((req, res) => {
    if (req.headers['x-shuan-desktop-token'] !== token) { res.writeHead(403); res.end('未授权'); return }
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname.startsWith('/bridge/')) {
      const upstream = http.request(bridgeUrl + url.pathname.slice('/bridge'.length) + url.search, { method: req.method, headers: { 'Content-Type': req.headers['content-type'] || 'application/json', 'X-Shuan-Bridge-Token': token } }, (incoming) => {
        res.writeHead(incoming.statusCode, { 'Content-Type': incoming.headers['content-type'] || 'application/json', 'Cache-Control': 'no-store' })
        incoming.pipe(res)
      })
      streams.add(upstream)
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('AI 服务未连接') })
      res.on('close', () => { upstream.destroy(); streams.delete(upstream) })
      req.pipe(upstream)
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return }
    try {
      const file = resolve(dist, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname))
      if (!file.startsWith(dist + sep) || !statSync(file).isFile()) throw new Error('资源不存在')
      res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https://translate.googleapis.com https://translate.google.com; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'" })
      res.end(req.method === 'HEAD' ? undefined : readFileSync(file))
    } catch { res.writeHead(404); res.end('资源不存在') }
  })
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done) })
  const url = `http://127.0.0.1:${server.address().port}`
  return { url, token, child, bridgeUrl, async close() {
    stopping = true
    for (const stream of streams) stream.destroy()
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
    if (child.exitCode === null) {
      child.kill('SIGTERM')
      await Promise.race([new Promise((done) => child.once('exit', done)), delay(8000)])
      if (child.exitCode === null) { child.kill('SIGKILL'); await new Promise((done) => child.once('exit', done)) }
    }
  } }
}

/* 书案 · 启动验收：自启服务、隔离目录，不借用用户已有端口或 Key。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function reservePort(host = '127.0.0.1') {
  const server = net.createServer()
  server.listen(0, host)
  await once(server, 'listening')
  return { server, port: server.address().port }
}
async function freePort() {
  const { server, port } = await reservePort()
  await new Promise((resolve) => server.close(resolve))
  return port
}
function launch(bridgePort, webPort, overrides = {}) {
  const home = mkdtempSync(join(tmpdir(), 'shuan-start-verify-'))
  const child = spawn(process.execPath, [join(PROJECT_ROOT, 'scripts/start.mjs'), '--port', String(webPort)], {
    cwd: tmpdir(), // 特意不从项目启动
    env: { ...process.env, SHUAN_BRIDGE_PORT: String(bridgePort), SHUAN_DSH_HOME: home,
      SHUAN_DSH_WORKSPACE: join(home, 'workspace'), SHUAN_DSH_BIN: '', SHUAN_DSH_STUB: '',
      SHUAN_DEEPSEEK_API_KEY: '', DEEPSEEK_API_KEY: 'must-not-be-inherited', ...overrides },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (d) => { log += d })
  child.stderr.on('data', (d) => { log += d })
  const closed = once(child, 'close')
  return { child, closed, log: () => log }
}

test('显式指定不存在的 DSH 时启动失败，不借用个人安装', { timeout: 10000 }, async () => {
  const bridgePort = await freePort()
  const webPort = await freePort()
  const run = launch(bridgePort, webPort, { SHUAN_DSH_BIN: 'missing-dsh-for-verification.js' })
  try {
    const [code] = await run.closed
    assert.equal(code, 1)
    assert.match(run.log(), /npm ci/)
    await assertClosed(`http://127.0.0.1:${bridgePort}/health`)
    await assertClosed(`http://localhost:${webPort}`)
  } finally { await stop(run) }
})
async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { return await fetch(url, { signal: AbortSignal.timeout(500) }) } catch { await delay(100) }
  }
  throw new Error(`服务未就绪：${url}`)
}
async function assertClosed(url) {
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(500) }))
}
async function stop(run) {
  run.child.kill('SIGTERM')
  const timer = setTimeout(() => run.child.kill('SIGKILL'), 10000)
  try { return await run.closed } finally { clearTimeout(timer) }
}

test('统一启动可从其他目录运行，不继承个人 Key，退出后端口释放', { timeout: 20000 }, async () => {
  const bridgePort = await freePort()
  const webPort = await freePort()
  const run = launch(bridgePort, webPort)
  try {
    const health = await (await waitFor(`http://127.0.0.1:${bridgePort}/health`)).json()
    assert.equal(health.bin, join(PROJECT_ROOT, 'node_modules/@deepseek-ai/dsh/lib/bin.js'))
    assert.equal(health.keySet, false)
    assert.equal(health.ok, false)
    assert.equal((await waitFor(`http://localhost:${webPort}`)).status, 200)
  } finally { assert.equal((await stop(run))[0], 0, run.log()) }
  await assertClosed(`http://127.0.0.1:${bridgePort}/health`)
  await assertClosed(`http://localhost:${webPort}`)
})

for (const occupied of ['bridge', 'web']) {
  test(`${occupied} 端口占用时整组启动失败，不停止占用者`, { timeout: 20000 }, async () => {
    const reserved = await reservePort(occupied === 'bridge' ? '127.0.0.1' : 'localhost')
    const other = await freePort()
    const bridgePort = occupied === 'bridge' ? reserved.port : other
    const webPort = occupied === 'web' ? reserved.port : other
    const run = launch(bridgePort, webPort)
    const timeout = setTimeout(() => run.child.kill('SIGTERM'), 10000)
    try {
      const [code] = await run.closed
      assert.notEqual(code, 0, run.log())
      assert.equal(reserved.server.listening, true)
      await assertClosed(`http://${occupied === 'bridge' ? 'localhost' : '127.0.0.1'}:${other}`)
    } finally {
      clearTimeout(timeout)
      await stop(run)
      await new Promise((resolve) => reserved.server.close(resolve))
    }
  })
}

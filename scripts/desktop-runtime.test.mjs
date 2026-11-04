import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('桌面服务自行启动受保护的桥，资源访问隔离，退出后端口关闭', async () => {
  assert.ok(existsSync(new URL('../desktop/runtime.mjs', import.meta.url)), '需要桌面运行服务')
  const { startDesktopRuntime } = await import('../desktop/runtime.mjs')
  const root = mkdtempSync(join(tmpdir(), 'shuan-desktop-runtime-'))
  const runtime = await startDesktopRuntime({ root, appRoot: new URL('..', import.meta.url).pathname, stub: true })
  try {
    assert.equal((await fetch(runtime.url)).status, 403)
    const headers = { 'X-Shuan-Desktop-Token': runtime.token }
    const res = await fetch(runtime.url, { headers })
    assert.equal(res.status, 200)
    assert.match(await res.text(), /书案/)
    const health = await fetch(runtime.url + '/bridge/health', { headers }).then((value) => value.json())
    assert.equal(health.api, 3)
    assert.ok(health.home.startsWith(root))
    assert.ok(health.workspace.startsWith(root))
    assert.equal((await fetch(runtime.bridgeUrl + '/health')).status, 403)
    assert.equal((await fetch(runtime.url + '/../../package.json', { headers })).status, 404)
  } finally { await runtime.close() }
  await assert.rejects(fetch(runtime.url))
  await assert.rejects(fetch(runtime.bridgeUrl + '/health'))
})

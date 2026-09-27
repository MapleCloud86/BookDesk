/* Web 隔离器使用真实 DSH 的零额度验收；不复用个人 home 或工作目录。 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebRuntimes } from '../server/web-runtimes.mjs'
const root = mkdtempSync(join(tmpdir(), 'shuan-web-runtime-'))
const oldStub = process.env.SHUAN_DSH_STUB
process.env.SHUAN_DSH_STUB = ''
const manager = new WebRuntimes(root, () => ({ apiKey: 'sk-invalid-web-isolation-verify', model: 'deepseek-v4-flash' }))
try {
  const a = await manager.get({ id: 'guest-alpha', role: 'guest' })
  const b = await manager.get({ id: 'owner', role: 'owner' })
  const [ah, bh] = await Promise.all([fetch(a.url + '/health').then((r) => r.json()), fetch(b.url + '/health').then((r) => r.json())])
  assert.equal(ah.stub, false)
  assert.equal(bh.stub, false)
  assert.notEqual(ah.home, bh.home)
  assert.notEqual(ah.workspace, bh.workspace)
  for (const entry of [a, b]) {
    const res = await fetch(entry.url + '/api/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 'same-session', prompt: '你好' }), signal: AbortSignal.timeout(45000) })
    const reply = await res.json()
    assert.match(reply.error, /AUTH|Authentication|api key.*invalid/i)
    assert.doesNotMatch(reply.error, /initialize.*超时/)
  }
  console.log('✓ Web 隔离器：两套真实 DSH/MCP 启动，同名会话使用独立 home/workspace，假 Key 正常返回认证失败')
} finally {
  await manager.close()
  if (oldStub === undefined) delete process.env.SHUAN_DSH_STUB
  else process.env.SHUAN_DSH_STUB = oldStub
  console.log(`诊断目录保留：${root}`)
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
const root = new URL('..', import.meta.url).pathname
test('桌面守卫拒绝取消页面隔离或暴露任意 IPC', async () => {
  assert.ok(existsSync(new URL('./desktop-check.mjs', import.meta.url)), '需要桌面边界守卫')
  const { checkDesktop } = await import('./desktop-check.mjs')
  assert.deepEqual(checkDesktop(root), [])
  const main = readFileSync(root + '/desktop/main.cjs', 'utf8')
  const preload = readFileSync(root + '/desktop/preload.cjs', 'utf8')
  assert.ok(checkDesktop(root, { 'desktop/main.cjs': main.replace('nodeIntegration: false', 'nodeIntegration: true') }).some((error) => error.includes('nodeIntegration')))
  assert.ok(checkDesktop(root, { 'desktop/preload.cjs': preload.replace('version: 1,', 'version: 1, invoke: ipcRenderer.invoke,') }).some((error) => error.includes('IPC')))
})

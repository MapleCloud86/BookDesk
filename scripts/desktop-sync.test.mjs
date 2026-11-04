import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DesktopStore } from '../desktop/store.mjs'

async function setup(transport) {
  assert.ok(existsSync(new URL('../desktop/sync.mjs', import.meta.url)), '需要同步协调器')
  const { DesktopSync } = await import('../desktop/sync.mjs')
  const store = new DesktopStore(mkdtempSync(join(tmpdir(), 'shuan-desktop-sync-')))
  store.write('sessions', [{ id: 's1', title: '本机对话', createdAt: 1 }])
  const sync = new DesktopSync(store, transport)
  await sync.configure(true)
  return { store, sync }
}

test('网络失败保留队列和本地内容，重试只确认云端明确保存的记录', async () => {
  let fails = true
  const { store, sync } = await setup({ account: async () => ({ available: true, accountId: 'apple-a' }), exchange: async (packet) => {
    if (fails) throw new Error('网络不可用')
    return { accountId: 'apple-a', revisions: [], assets: [], savedIds: [packet.revisions[0].id], savedAssets: [], state: { token: 'cursor' } }
  } })
  const before = store.pending().revisions.length
  await sync.run()
  assert.match(sync.status().message, /网络不可用/)
  assert.equal(store.pending().revisions.length, before)
  assert.equal(store.read('sessions').value[0].title, '本机对话')
  fails = false
  await sync.run()
  assert.equal(store.pending().revisions.length, before - 1)
  assert.deepEqual(store.meta('cloud-state'), { token: 'cursor' })
  store.close()
})

test('Apple 账号变化时暂停，不能将旧数据上传至新账号', async () => {
  let accountId = 'apple-a', calls = 0
  const { store, sync } = await setup({ account: async () => ({ available: true, accountId }), exchange: async () => { calls++; return { accountId, savedIds: [], savedAssets: [] } } })
  await sync.run()
  accountId = 'apple-b'
  await sync.run()
  assert.equal(calls, 1)
  assert.equal(sync.status().state, 'account-changed')
  assert.equal(store.read('sessions').value[0].title, '本机对话')
  store.close()
})

test('下载事务失败不能推进游标，也不能提前确认上传记录', async () => {
  const { store, sync } = await setup({ account: async () => ({ available: true, accountId: 'apple-a' }), exchange: async (packet) => ({ accountId: 'apple-a', revisions: [{ id: 'bad' }], savedIds: packet.revisions.map((item) => item.id), savedAssets: [], state: 'bad-cursor' }) })
  const before = store.pending().revisions.length
  await sync.run()
  assert.equal(store.pending().revisions.length, before)
  assert.equal(store.meta('cloud-state'), null)
  assert.equal(sync.status().state, 'error')
  store.close()
})

test('同步并发请求共用一次传输，停用不清理本机数据', async () => {
  let calls = 0
  const { store, sync } = await setup({ account: async () => ({ available: true, accountId: 'apple-a' }), exchange: async () => { calls++; await new Promise((done) => setTimeout(done, 10)); return { accountId: 'apple-a', savedIds: [], savedAssets: [] } } })
  await Promise.all([sync.run(), sync.run()])
  assert.equal(calls, 1)
  await sync.configure(false)
  await sync.run()
  assert.equal(calls, 1)
  assert.equal(sync.status().state, 'disabled')
  assert.equal(store.read('sessions').value.length, 1)
  store.close()
})

test('退出时取消原生等待，不继续上传，未上传内容仍保留', async () => {
  let release, uploaded = 0
  const { store, sync } = await setup({ account: () => new Promise((done) => { release = done }), cancel: () => release({ available: true, accountId: 'apple-a' }), exchange: async () => { uploaded++; return { accountId: 'apple-a' } } })
  const running = sync.run()
  assert.equal(typeof sync.stop, 'function')
  await sync.stop()
  await running
  assert.equal(uploaded, 0)
  assert.ok(store.pendingCounts().revisions > 0)
  assert.equal(store.read('sessions').value.length, 1)
  store.close()
})

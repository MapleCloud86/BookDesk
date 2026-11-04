/* 桌面存储验收：隔离副本、真实 SQLite，不使用用户数据或云端额度。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const book = (id = 'b1') => ({ id, title: '原书', author: '作者', format: 'pdf', tags: [], category: 'c1', cover: { color: '#333', glyph: '书' }, progress: 0, addedAt: 1 })
const library = (books = [book()], annotations = []) => ({ books, annotations, categories: [{ id: 'c1', name: '默认' }], view: 'card' })
const note = { id: 'n1', documentId: 'b1', blockId: 'p1', quote: '原文', note: '原笔记', color: 'accent', createdAt: 1 }
async function replica() {
  const file = new URL('../desktop/store.mjs', import.meta.url)
  assert.ok(existsSync(file), '需要实现桌面 SQLite 存储')
  const { DesktopStore } = await import(file)
  return new DesktopStore(mkdtempSync(join(tmpdir(), 'shuan-desktop-store-')))
}
function edit(store, key, transform) {
  const base = store.read(key)
  return store.write(key, transform(structuredClone(base.value)), base.revision)
}
function transfer(from, to, reverse = false) {
  const packet = from.pending()
  to.receive({ ...packet, revisions: reverse ? [...packet.revisions].reverse() : packet.revisions })
  from.acknowledge(packet.revisions.map((item) => item.id), packet.assets.map((item) => item.hash))
}

test('离线保存与重启保留书籍、原文件和正文锚点', async () => {
  const a = await replica()
  const source = 'data:application/pdf;base64,' + Buffer.from('%PDF test content').toString('base64')
  a.write('library', library([{ ...book(), fileData: source, blocks: [{ id: 'p1', text: '正文' }] }]))
  const raw = a.db.prepare('SELECT value FROM kv WHERE key=?').get('library').value
  assert.ok(!raw.includes(source), '原文件不能继续嵌进 SQLite 快照')
  const packet = a.pending()
  const pdf = packet.assets.find((asset) => readFileSync(asset.path).toString().startsWith('%PDF'))
  assert.ok(pdf)
  const root = a.root
  a.close()
  const { DesktopStore } = await import('../desktop/store.mjs')
  const reopened = new DesktopStore(root)
  assert.equal(reopened.read('library').value.books[0].fileData, source)
  assert.equal(reopened.read('library').value.books[0].blocks[0].id, 'p1')
  reopened.close()
})

test('两台设备分别改标题和进度，重复、反序接收仍收敛', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library())
  transfer(a, b, true)
  edit(a, 'library', (value) => { value.books[0].title = '新书名'; return value })
  edit(b, 'library', (value) => { value.books[0].progress = 0.6; return value })
  const packet = a.pending()
  b.receive(packet); b.receive(packet)
  transfer(b, a, true)
  assert.equal(a.read('library').value.books[0].title, '新书名')
  assert.equal(a.read('library').value.books[0].progress, 0.6)
  assert.deepEqual(a.read('library').value.books, b.read('library').value.books)
  a.close(); b.close()
})

test('旧界面只提交自己改动，不覆盖已收到的远端书籍或字段', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library()); transfer(a, b)
  const stale = a.read('library')
  edit(b, 'library', (value) => { value.books.push(book('b2')); value.books[0].progress = 0.7; return value })
  transfer(b, a)
  stale.value.books[0].title = '本机标题'
  a.write('library', stale.value, stale.revision)
  const current = a.read('library').value
  assert.equal(current.books.length, 2)
  assert.equal(current.books.find((item) => item.id === 'b1').progress, 0.7)
  a.close(); b.close()
})

test('删除与离线编辑合并，旧设备不能使书籍复活', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library()); transfer(a, b)
  edit(a, 'library', (value) => ({ ...value, books: [] }))
  for (let i = 0; i < 4; i++) edit(b, 'library', (value) => { value.books[0].title = `离线${i}`; return value })
  transfer(b, a); transfer(a, b)
  assert.deepEqual(a.read('library').value.books, [])
  assert.deepEqual(b.read('library').value.books, [])
  a.close(); b.close()
})

test('同条笔记并发修改保留两个版本，明确选择后消除冲突', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library([book()], [note])); transfer(a, b)
  edit(a, 'library', (value) => { value.annotations[0].note = 'Mac A'; return value })
  edit(b, 'library', (value) => { value.annotations[0].note = 'Mac B'; return value })
  transfer(a, b); transfer(b, a)
  const conflict = a.conflicts()[0]
  assert.deepEqual(new Set(conflict.versions.map((item) => item.value)), new Set(['Mac A', 'Mac B']))
  a.resolveConflict(conflict.key, '保留的版本')
  transfer(a, b)
  assert.equal(b.read('library').value.annotations[0].note, '保留的版本')
  assert.deepEqual(b.conflicts(), [])
  a.close(); b.close()
})

test('会话事件按唯一 ID 合并，投影不重复执行已应用建议', async () => {
  const a = await replica(), b = await replica()
  const s = { id: 's1', title: '会话', createdAt: 1 }
  const event = (id, type) => ({ id, seq: 1, ts: 1, type, payload: { proposalId: 'p1', status: 'applied' } })
  a.write('sessions', [s]); a.write('session:s1:events', [event('e1', 'proposal.create')]); transfer(a, b)
  edit(a, 'session:s1:events', (events) => [...events, event('e2', 'proposal.resolve')])
  edit(b, 'session:s1:events', (events) => [...events, event('e3', 'assistant.message')])
  transfer(a, b); transfer(b, a)
  const events = a.read('session:s1:events').value
  assert.equal(events.length, 3)
  assert.equal(events.filter((item) => item.id === 'e1').length, 1)
  assert.deepEqual(events.map((item) => item.seq), [1, 2, 3])
  assert.equal(events[0].payload.status, 'applied')
  assert.deepEqual(events, b.read('session:s1:events').value)
  a.close(); b.close()
})

test('本机缓存与偏好不进入同步，上传未确认前持续保留', async () => {
  const a = await replica()
  a.write('library:prefs', { view: 'list' })
  a.write('translate:zh:b1:p1', { text: '译文' })
  assert.equal(a.pending().revisions.length, 0)
  a.write('library', library())
  const pending = a.pending().revisions.length
  assert.ok(pending > 0)
  assert.equal(a.pending().revisions.length, pending)
  a.acknowledge(['不存在'], [])
  assert.equal(a.pending().revisions.length, pending)
  a.close()
})

test('首次完整迁移含对话且只允许空库，错误备份不会部分写入', async () => {
  const a = await replica()
  assert.throws(() => a.importEmpty({ library: library(), sessions: [{ id: 's1' }] }))
  assert.equal(a.read('library').value, null)
  const values = { library: library(), sessions: [{ id: 's1', title: '历史', createdAt: 1 }], 'session:s1:events': [{ id: 'e1', seq: 1, ts: 1, type: 'user.message', payload: { text: '提问' } }] }
  a.importEmpty(values)
  assert.deepEqual(a.export().library, values.library)
  assert.equal(a.export()['session:s1:events'][0].payload.text, '提问')
  assert.throws(() => a.importEmpty(values), /已有/)
  a.close()
})

test('损坏附件拒绝接收，事务和待上传数据不被改写', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library([{ ...book(), fileData: 'data:application/pdf;base64,dGVzdA==' }]))
  const packet = a.pending()
  packet.assets[0] = { ...packet.assets[0], data: Buffer.from('damaged').toString('base64'), path: undefined }
  assert.throws(() => b.receive(packet), /校验/)
  assert.equal(b.read('library').value, null)
  a.close(); b.close()
})

test('阅读锚点与最远进度分别同步，回读不能抹掉已读进度', async () => {
  const a = await replica(), b = await replica()
  a.write('reading-position:b1', { id: 'p5', fraction: 0.4, progress: 0.8, farthest: 0.8 }); transfer(a, b)
  edit(a, 'reading-position:b1', () => ({ id: 'p1', fraction: 0, progress: 0.1, farthest: 0.8 }))
  edit(b, 'reading-position:b1', () => ({ id: 'p6', fraction: 0.2, progress: 0.9, farthest: 0.9 }))
  transfer(b, a); transfer(a, b)
  a.write('reading-position:b1', { id: 'p2', fraction: 0, progress: 0.2, farthest: 0.2 })
  transfer(a, b)
  assert.equal(b.read('reading-position:b1').value.id, 'p2')
  assert.equal(b.read('reading-position:b1').value.farthest, 0.9)
  a.close(); b.close()
})

test('一次提交合并远端后，下次旧界面提交仍不能删掉远端新增书', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library()); transfer(a, b)
  const stale = a.read('library')
  edit(b, 'library', (value) => { value.books.push(book('b2')); return value }); transfer(b, a)
  stale.value.books[0].title = '第一次'
  const response = a.write('library', stale.value, stale.revision)
  stale.value.books[0].title = '第二次'
  a.write('library', stale.value, response.revision)
  assert.equal(a.read('library').value.books.length, 2)
  a.close(); b.close()
})

test('CloudKit 回流重排 JSON 键时仍按同一事件去重', async () => {
  const a = await replica()
  a.write('library', library())
  const ordered = (value) => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value
  const packet = ordered(a.pending())
  assert.doesNotThrow(() => a.receive(packet))
  assert.equal(a.read('library').value.books.length, 1)
  a.close()
})

test('保存无关字段不能使旧界面被视为已看到远端笔记', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library([book()], [note])); transfer(a, b)
  const stale = a.read('library')
  edit(b, 'library', (value) => { value.annotations[0].note = '远端新笔记'; return value }); transfer(b, a)
  stale.value.books[0].title = '无关修改'
  const next = a.write('library', stale.value, stale.revision)
  stale.value.annotations[0].note = '旧界面本机笔记'
  a.write('library', stale.value, next.revision)
  assert.equal(a.conflicts().length, 1)
  assert.deepEqual(new Set(a.conflicts()[0].versions.map((item) => item.value)), new Set(['远端新笔记', '旧界面本机笔记']))
  a.close(); b.close()
})

test('大型译文缓存附件仅本机，真正同步引用同摘要后才上传', async () => {
  const a = await replica()
  const text = '译文'.repeat(20000)
  a.write('translate:zh:b1:p1', { text })
  assert.equal(a.pending().assets.length, 0)
  a.write('library', library([book()], [{ ...note, note: text }]))
  assert.ok(a.pending().assets.length > 0)
  a.close()
})

test('附件超过一批时先传依赖，不能发布引用缺失的修改记录', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library([{ ...book(), blocks: Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, type: 'paragraph', text: String(i).padStart(4, '0') + 'x'.repeat(65536) })) }]))
  let batches = 0
  while (a.pending().revisions.length || a.pending().assets.length) {
    const packet = a.pending()
    assert.doesNotThrow(() => b.receive(packet))
    a.acknowledge(packet.revisions.map((item) => item.id), packet.assets.map((item) => item.hash))
    assert.ok(++batches < 10)
  }
  assert.equal(b.read('library').value.books[0].blocks.length, 201)
  a.close(); b.close()
})

test('附件写入一半失败后，恢复空间可重新保存同一文件', async () => {
  const a = await replica()
  const source = 'data:application/pdf;base64,' + Buffer.from('%PDF original bytes').toString('base64')
  const original = fs.writeFileSync
  try {
    fs.writeFileSync = (file, bytes, options) => {
      if (String(file).startsWith(a.assetsRoot + '/')) {
        original(file, Buffer.from(bytes).subarray(0, 2), options)
        throw Object.assign(new Error('磁盘空间不足'), { code: 'ENOSPC' })
      }
      return original(file, bytes, options)
    }
    syncBuiltinESMExports()
    assert.throws(() => a.write('library', library([{ ...book(), fileData: source }])), /空间不足/)
  } finally { fs.writeFileSync = original; syncBuiltinESMExports() }
  assert.equal(a.read('library').value, null)
  assert.doesNotThrow(() => a.write('library', library([{ ...book(), fileData: source }])))
  assert.equal(a.read('library').value.books[0].fileData, source)
  a.close()
})

test('分批下载书目字段时只展示完整记录，不生成无封面的损坏书籍', async () => {
  const a = await replica(), b = await replica()
  a.write('library', library())
  const packet = a.pending()
  const partial = packet.revisions.filter((op) => JSON.parse(op.key)[0] === 'book' && JSON.parse(op.key)[2] !== 'cover')
  b.receive({ revisions: partial })
  assert.deepEqual(b.read('library').value.books, [])
  b.receive(packet)
  assert.equal(b.read('library').value.books[0].title, '原书')
  a.close(); b.close()
})

test('大型结构化工具结果随附件同步后仍保留事件身份和顺序', async () => {
  const a = await replica(), b = await replica()
  a.write('sessions', [{ id: 's1', title: '长结果', createdAt: 1 }])
  const rows = Array.from({ length: 4000 }, (_, id) => ({ id, text: '结构化结果'.repeat(12) }))
  a.write('session:s1:events', [{ id: 'e1', seq: 1, ts: 1, type: 'tool.result', payload: { rows } }])
  transfer(a, b)
  const events = b.read('session:s1:events').value
  assert.equal(events[0].id, 'e1')
  assert.equal(events[0].seq, 1)
  assert.equal(events[0].payload.rows.length, 4000)
  a.close(); b.close()
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebStore, hashPassword } from '../server/web-store.mjs'

const create = () => new WebStore(join(mkdtempSync(join(tmpdir(), 'shuan-auth-')), 'web.sqlite'))
test('密码校验、令牌摘要与主人退出', async () => {
  const db = create()
  db.setOwner('owner', await hashPassword('a-long-private-password'))
  assert.equal(await db.login('owner', 'wrong'), null)
  const token = await db.login('owner', 'a-long-private-password')
  assert.equal(db.identity(token).role, 'owner')
  assert.equal(db.identity('invented'), null)
  db.logout(token)
  assert.equal(db.identity(token), null)
  db.close()
})
test('游客每日十次、幂等、主人不限额与重启保留', () => {
  const db = create()
  const token = db.guest()
  const user = db.identity(token)
  const day = '2026-09-24'
  assert.equal(db.reserve(user, 'r0', day).remaining, 9)
  assert.equal(db.reserve(user, 'r0', day).duplicate, true)
  for (let i = 1; i < 10; i++) db.reserve(user, `r${i}`, day)
  assert.throws(() => db.reserve(user, 'overflow', day), /今日/)
  assert.equal(db.reserve(user, 'tomorrow', '2026-09-25').remaining, 9)
  for (let i = 0; i < 12; i++) db.reserve({ id: 'owner', role: 'owner' }, `o${i}`, day)
  const file = db.file
  db.close()
  const reopened = new WebStore(file)
  assert.equal(reopened.identity(token).id, user.id)
  assert.equal(reopened.remaining(user, day), 0)
  reopened.close()
})
test('主人数据版本冲突不会覆盖，释放尚未执行的额度', () => {
  const db = create()
  assert.deepEqual(db.read('library'), { value: null, version: 0 })
  assert.equal(db.write('library', { books: [1] }, 0), 1)
  assert.throws(() => db.write('library', { books: [2] }, 0), /另一/)
  assert.deepEqual(db.read('library').value, { books: [1] })
  const user = db.identity(db.guest())
  db.reserve(user, 'fail')
  db.release(user, 'fail')
  assert.equal(db.remaining(user), 10)
  const file = db.file
  db.close()
  const reopened = new WebStore(file)
  assert.deepEqual(reopened.read('library').value, { books: [1] })
  reopened.close()
})
test('首次完整迁移包含对话，已有数据拒绝且事务不改动原书库', () => {
  const db = create()
  const values = { library: { books: [{ id: 'original', title: '原书', cover: { color: '#fff', glyph: '书' } }] }, sessions: [{ id: 's1', title: '对话' }], 'session:s1:events': [{ seq: 1, type: 'user.message', payload: { text: '你好' } }] }
  db.importEmpty(values)
  assert.deepEqual(db.read('session:s1:events').value, values['session:s1:events'])
  assert.throws(() => db.importEmpty({ library: { books: [] }, sessions: [] }), /已有/)
  assert.equal(db.read('library').value.books[0].id, 'original')
  db.close()
})
test('总体验额度只限制游客，事务失败不会消耗个人次数', () => {
  const db = create()
  const previous = process.env.SHUAN_GUEST_DAILY_TOTAL
  process.env.SHUAN_GUEST_DAILY_TOTAL = '1'
  try {
    const a = db.identity(db.guest()), b = db.identity(db.guest())
    db.reserve(a, 'a', '2026-09-24', 'test-ip')
    assert.throws(() => db.reserve(b, 'b', '2026-09-24', 'test-ip'), /总额度/)
    assert.equal(db.remaining(b, '2026-09-24'), 10)
    assert.equal(db.reserve({ id: 'owner', role: 'owner' }, 'owner', '2026-09-24', 'test-ip').remaining, null)
  } finally {
    if (previous === undefined) delete process.env.SHUAN_GUEST_DAILY_TOTAL
    else process.env.SHUAN_GUEST_DAILY_TOTAL = previous
    db.close()
  }
})

test('错误迁移文件不污染空私人空间', () => {
  const db = create()
  assert.throws(() => db.importEmpty({ library: { books: [null] }, sessions: [] }), /书籍/)
  assert.throws(() => db.importEmpty({ library: { books: [] }, sessions: ['bad'] }), /会话/)
  assert.deepEqual(db.snapshot(), {})
  db.close()
})

test('列表与图注译文键可随完整备份导入和重启恢复，非法键仍拒绝', () => {
  const db = create()
  const key = 'translate:zh-CN:book-test:figure#0'
  const translation = { src: 'An illustration.', text: '一幅插图。' }
  db.importEmpty({ library: { books: [] }, sessions: [], [key]: translation })
  assert.deepEqual(db.read(key).value, translation)
  const file = db.file
  db.close()
  const reopened = new WebStore(file)
  assert.deepEqual(reopened.snapshot()[key].value, translation)
  for (const invalid of ['', '../library', 'bad/key', 'bad key', 'x'.repeat(201)]) {
    assert.throws(() => reopened.importEmpty({ library: { books: [] }, sessions: [], [invalid]: {} }), /备份键无效/)
  }
  assert.deepEqual(reopened.read(key).value, translation)
  reopened.close()
})

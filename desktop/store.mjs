/* 桌面事实源：事务 SQLite、独立原文件、持久上传队列与可合并的字段版本。 */
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync, openSync, closeSync, fsyncSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { flatten, changes, registers, project, validateRevision, stableJSON } from './replica.mjs'

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const validKey = (key) => typeof key === 'string' && /^[\w:.#-]{1,200}$/.test(key)
const assetRef = (value) => value && typeof value === 'object' && !Array.isArray(value) && typeof value.$shuanAsset === 'string'
const equal = (a, b) => stableJSON(a) === stableJSON(b)

export class DesktopStore {
  constructor(root) {
    this.root = root
    this.assetsRoot = join(root, 'assets')
    mkdirSync(this.assetsRoot, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(root, 'workspace.sqlite'))
    chmodSync(join(root, 'workspace.sqlite'), 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE IF NOT EXISTS revisions(id TEXT PRIMARY KEY,data TEXT NOT NULL,sent INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS assets(hash TEXT PRIMARY KEY,sent INTEGER NOT NULL DEFAULT 0,sync INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);`)
    if (!this.db.prepare('PRAGMA table_info(assets)').all().some((column) => column.name === 'sync')) this.db.exec('ALTER TABLE assets ADD COLUMN sync INTEGER NOT NULL DEFAULT 1')
    if (!this.meta('device')) this.setMeta('device', randomUUID())
    this.baselines = new Map()
    this.regs = null
  }
  meta(key) { const value = this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value; return value ? JSON.parse(value) : null }
  setMeta(key, value) { this.db.prepare('INSERT INTO metadata VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)) }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try { const value = fn(); this.db.exec('COMMIT'); return value } catch (error) { this.db.exec('ROLLBACK'); this.regs = null; throw error }
  }
  allRevisions() { return this.db.prepare('SELECT data FROM revisions').all().map((row) => JSON.parse(row.data)) }
  assetPath(digest) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('附件摘要无效')
    return join(this.assetsRoot, digest)
  }
  putAsset(bytes, sent = false, sync = true) {
    const digest = hash(bytes), path = this.assetPath(digest)
    if (!existsSync(path)) {
      const temporary = join(this.assetsRoot, 'pending-' + randomUUID())
      writeFileSync(temporary, bytes, { mode: 0o600, flag: 'wx' })
      const fd = openSync(temporary, 'r')
      try { fsyncSync(fd) } finally { closeSync(fd) }
      renameSync(temporary, path)
      const directory = openSync(this.assetsRoot, 'r')
      try { fsyncSync(directory) } finally { closeSync(directory) }
    }
    else if (hash(readFileSync(path)) !== digest) throw new Error('本机附件校验失败')
    this.db.prepare('INSERT INTO assets(hash,sent,sync) VALUES(?,?,?) ON CONFLICT(hash) DO UPDATE SET sent=MAX(assets.sent,excluded.sent),sync=MAX(assets.sync,excluded.sync)').run(digest, Number(sent), Number(sync))
    return digest
  }
  pack(value, compact = true, sync = true) {
    if (value === undefined) return null
    if (typeof value === 'string') {
      const match = /^(data:[^,]*;base64,)([A-Za-z0-9+/=\s]*)$/.exec(value)
      if (match) return { $shuanAsset: this.putAsset(Buffer.from(match[2], 'base64'), false, sync), encoding: 'data-url', prefix: match[1] }
      if (Buffer.byteLength(value) > 64 * 1024) return { $shuanAsset: this.putAsset(Buffer.from(value), false, sync), encoding: 'text' }
      return value
    }
    if (value === null || typeof value !== 'object') return value
    if (assetRef(value)) throw new Error('输入不能包含内部附件标记')
    const packed = Array.isArray(value) ? value.map((item) => this.pack(item, true, sync)) : Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, this.pack(item, true, sync)]))
    const json = JSON.stringify(packed)
    return compact && Buffer.byteLength(json) > 128 * 1024 ? { $shuanAsset: this.putAsset(Buffer.from(json), false, sync), encoding: 'json' } : packed
  }
  expand(value, seen = new Set()) {
    if (assetRef(value)) {
      if (seen.has(value.$shuanAsset)) throw new Error('附件引用存在循环')
      const bytes = readFileSync(this.assetPath(value.$shuanAsset))
      if (hash(bytes) !== value.$shuanAsset) throw new Error('附件校验失败')
      if (value.encoding === 'data-url') return value.prefix + bytes.toString('base64')
      if (value.encoding === 'text') return bytes.toString()
      if (value.encoding !== 'json') throw new Error('附件编码无效')
      return this.expand(JSON.parse(bytes.toString()), new Set([...seen, value.$shuanAsset]))
    }
    if (Array.isArray(value)) return value.map((item) => this.expand(item, seen))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.expand(item, seen)]))
    return value
  }
  packedValue(key) {
    if (!validKey(key)) throw new Error('存储键无效')
    const row = this.db.prepare('SELECT value FROM kv WHERE key=?').get(key)
    return row ? JSON.parse(row.value) : null
  }
  read(key) {
    const packed = this.packedValue(key)
    const value = this.expand(packed)
    const fields = flatten(key, packed)
    const regs = fields === null ? new Map() : (this.regs ??= registers(this.allRevisions()))
    const revision = randomUUID()
    // Baselines keep small packed values, never copies of original PDF/base64 bytes.
    this.baselines.set(revision, { key, fields, frontier: Object.fromEntries([...regs].map(([target, reg]) => [target, reg.tips.map((op) => op.id)])) })
    const previous = [...this.baselines].filter(([, entry]) => entry.key === key)
    if (previous.length > 32) this.baselines.delete(previous[0][0])
    return { value, revision }
  }
  write(key, value, revision) {
    return this.transaction(() => this.writeInside(key, value, revision))
  }
  writeInside(key, value, revision) {
    if (!validKey(key)) throw new Error('存储键无效')
    const base = revision ? this.baselines.get(revision) : this.baselines.get(this.read(key).revision)
    if (!base || base.key !== key) throw new Error('读取版本已失效，请重新读取后保存')
    const before = base.fields, after = flatten(key, value)
    const observed = { ...base.frontier }
    if (after) for (const [field, item] of after) after.set(field, this.pack(item))
    if (after === null) {
      this.savePacked(key, this.pack(value, true, false))
    } else {
      const delta = changes(before, after)
      for (const change of delta) observed[change.key] = [this.addRevision(change.key, change.value, change.unset, base.frontier[change.key] ?? []).id]
      // Queries and window preferences remain local, outside the synchronized entities.
      if (key === 'library') {
        const { books: _books, annotations: _notes, categories: _categories, ...prefs } = value ?? {}
        this.savePacked('desktop:library-prefs', prefs)
      }
      if (after.size === 0 && !this.packedValue(key)) this.savePacked(key, value)
      this.rebuild()
    }
    const result = this.read(key)
    // The caller has seen its submitted snapshot, not necessarily concurrent remote additions.
    this.baselines.get(result.revision).fields = after
    this.baselines.get(result.revision).frontier = observed
    return result
  }
  addRevision(key, value, unset, parents) {
    const clock = (this.meta('clock') ?? 0) + 1
    this.setMeta('clock', clock)
    const op = { version: 1, id: randomUUID(), device: this.meta('device'), clock, key, value, unset, parents }
    validateRevision(op)
    this.db.prepare('INSERT INTO revisions(id,data,sent) VALUES(?,?,0)').run(op.id, JSON.stringify(op))
    this.regs = null
    return op
  }
  savePacked(key, value) { this.db.prepare('INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)) }
  rebuild() {
    const regs = this.regs ??= registers(this.allRevisions())
    for (const [key, value] of project(regs, (value) => assetRef(value) && value.encoding === 'json' ? JSON.parse(readFileSync(this.assetPath(value.$shuanAsset), 'utf8')) : value)) {
      const full = key === 'library' ? { view: 'card', ...(this.packedValue('desktop:library-prefs') ?? {}), ...value } : value
      this.savePacked(key, full)
    }
  }
  pending() {
    const assets = this.db.prepare('SELECT hash FROM assets WHERE sent=0 AND sync=1 ORDER BY rowid LIMIT 200').all().map((row) => ({ hash: row.hash, path: this.assetPath(row.hash) }))
    const available = new Set([...this.db.prepare('SELECT hash FROM assets WHERE sent=1').all().map((row) => row.hash), ...assets.map((asset) => asset.hash)])
    const ready = (value, seen = new Set()) => {
      if (assetRef(value)) {
        if (!available.has(value.$shuanAsset) || seen.has(value.$shuanAsset)) return false
        if (value.encoding !== 'json') return true
        return ready(JSON.parse(readFileSync(this.assetPath(value.$shuanAsset), 'utf8')), new Set([...seen, value.$shuanAsset]))
      }
      if (Array.isArray(value)) return value.every((item) => ready(item, seen))
      if (value && typeof value === 'object') return Object.values(value).every((item) => ready(item, seen))
      return true
    }
    return {
      revisions: this.db.prepare('SELECT data FROM revisions WHERE sent=0 ORDER BY rowid').all().map((row) => JSON.parse(row.data)).filter((op) => ready(op.value)).slice(0, 200),
      assets,
    }
  }
  pendingCounts() {
    return { revisions: this.db.prepare('SELECT count(*) AS count FROM revisions WHERE sent=0').get().count, assets: this.db.prepare('SELECT count(*) AS count FROM assets WHERE sent=0 AND sync=1').get().count }
  }
  acknowledge(ids, assets) {
    this.transaction(() => {
      for (const id of ids) this.db.prepare('UPDATE revisions SET sent=1 WHERE id=?').run(id)
      for (const digest of assets) this.db.prepare('UPDATE assets SET sent=1 WHERE hash=?').run(digest)
    })
  }
  receive({ revisions = [], assets = [], state } = {}) {
    for (const op of revisions) validateRevision(op)
    const bytes = assets.map((asset) => {
      const value = asset.data !== undefined ? Buffer.from(asset.data, 'base64') : readFileSync(asset.path)
      if (hash(value) !== asset.hash) throw new Error('同步附件校验失败')
      return value
    })
    return this.transaction(() => {
      for (const value of bytes) this.putAsset(value, true)
      for (const op of revisions) {
        const old = this.db.prepare('SELECT data FROM revisions WHERE id=?').get(op.id)
        if (old && !equal(JSON.parse(old.data), op)) throw new Error('同步记录 ID 冲突')
        this.db.prepare('INSERT INTO revisions VALUES(?,?,1) ON CONFLICT(id) DO NOTHING').run(op.id, JSON.stringify(op))
        this.regs = null
        this.setMeta('clock', Math.max(this.meta('clock') ?? 0, op.clock))
      }
      this.rebuild()
      // Verify all references before acknowledging the CloudKit cursor, including JSON assets.
      for (const row of this.db.prepare('SELECT value FROM kv').all()) this.expand(JSON.parse(row.value))
      if (state !== undefined) this.setMeta('cloud-state', state)
      return this.export()
    })
  }
  conflicts() {
    return [...(this.regs ??= registers(this.allRevisions()))].filter(([key, reg]) => {
      const [collection, , field] = JSON.parse(key)
      return collection === 'note' && field === 'note' && new Set(reg.tips.map((op) => JSON.stringify(op.value))).size > 1
    }).map(([key, reg]) => ({ key, annotationId: JSON.parse(key)[1], versions: reg.tips.map((op) => ({ id: op.id, device: op.device, value: this.expand(op.value) })) }))
  }
  resolveConflict(key, value) {
    if (typeof value !== 'string') throw new Error('笔记内容无效')
    const conflict = this.conflicts().find((item) => item.key === key)
    if (!conflict) throw new Error('冲突已变更，请重新读取')
    this.transaction(() => { this.addRevision(key, value, false, conflict.versions.map((item) => item.id)); this.rebuild() })
  }
  importEmpty(values) {
    if (this.read('library').value?.books?.length || this.read('sessions').value?.length) throw new Error('桌面书库已有数据，不能执行首次迁移')
    if (!values || !Array.isArray(values.library?.books) || !Array.isArray(values.sessions ?? [])) throw new Error('备份缺少书库或会话列表')
    for (const item of values.library.books) if (!item || typeof item.id !== 'string' || typeof item.title !== 'string' || typeof item.cover?.color !== 'string' || typeof item.cover?.glyph !== 'string') throw new Error('书籍记录格式错误')
    for (const session of values.sessions ?? []) {
      if (!session || typeof session.id !== 'string' || typeof session.title !== 'string' || !Array.isArray(values[`session:${session.id}:events`])) throw new Error('会话备份格式错误')
    }
    for (const [key, value] of Object.entries(values)) {
      if (!validKey(key)) throw new Error('备份键无效')
      if (/^session:.+:events$/.test(key) && (!Array.isArray(value) || value.some((event) => !event || typeof event.id !== 'string' || typeof event.type !== 'string' || !event.payload || typeof event.payload !== 'object'))) throw new Error('事件备份格式错误')
    }
    this.transaction(() => { for (const [key, value] of Object.entries(values)) this.writeInside(key, value) })
  }
  export() { return Object.fromEntries(this.db.prepare('SELECT key,value FROM kv WHERE key NOT LIKE \'desktop:%\'').all().map((row) => [row.key, this.expand(JSON.parse(row.value))])) }
  close() { this.db.close() }
}

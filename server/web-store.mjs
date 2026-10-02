/* Web 身份、每日额度和主人存储：单机事务，不信任浏览器传入的权限。 */
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
const derive = promisify(scrypt)
const digest = (s) => createHash('sha256').update(s).digest('hex')
export const chinaDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
// 列表项和图注译文使用 blockId#index；键只作 SQLite 参数，不作为路径。
export const validStorageKey = (key) => typeof key === 'string' && /^[\w:.#-]{1,200}$/.test(key)
export async function hashPassword(password) {
  if (password.length < 12) throw new Error('主人密码至少 12 位')
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${Buffer.from(await derive(password, salt, 64)).toString('hex')}`
}
export class WebStore {
  constructor(file) {
    this.file = file
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    chmodSync(file, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT, password TEXT);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT, role TEXT, expires INTEGER);
      CREATE TABLE IF NOT EXISTS turns (uid TEXT, request TEXT, day TEXT, PRIMARY KEY(uid,request));
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT, version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS rates (key TEXT PRIMARY KEY, count INTEGER, expires INTEGER);`)
  }
  setOwner(name, passwordHash) {
    this.db.prepare('INSERT INTO owner VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,password=excluded.password').run(name, passwordHash)
    this.db.prepare("DELETE FROM sessions WHERE role='owner'").run()
  }
  hasOwner() { return !!this.db.prepare('SELECT id FROM owner').get() }
  session(uid, role) {
    const token = randomBytes(32).toString('hex')
    this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(digest(token), uid, role, Date.now() + (role === 'owner' ? 7 : 365) * 86400_000)
    return token
  }
  guest() { return this.session(`guest-${randomBytes(16).toString('hex')}`, 'guest') }
  async login(name, password) {
    const owner = this.db.prepare('SELECT * FROM owner').get()
    // 未配置或账号错误也执行派生，避免通过明显耗时差异枚举账号。
    const [salt, hex] = (owner?.password || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':')
    const actual = Buffer.from(await derive(password, salt, 64))
    if (!timingSafeEqual(actual, Buffer.from(hex, 'hex')) || owner?.name !== name) return null
    return this.session('owner', 'owner')
  }
  identity(token) {
    if (!token) return null
    const row = this.db.prepare('SELECT uid,role FROM sessions WHERE token=? AND expires>?').get(digest(token), Date.now())
    return row ? { id: row.uid, role: row.role } : null
  }
  logout(token) { this.db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token || '')) }
  remaining(user, day = chinaDay()) {
    if (user.role === 'owner') return null
    return Math.max(0, 10 - this.db.prepare('SELECT count(*) AS n FROM turns WHERE uid=? AND day=?').get(user.id, day).n)
  }
  reserve(user, request, day = chinaDay(), ip = null) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const duplicate = !!this.db.prepare('SELECT 1 FROM turns WHERE uid=? AND request=?').get(user.id, request)
      if (!duplicate) {
        if (this.remaining(user, day) === 0) throw new Error('今日 10 次 AI 提问已用完，北京时间零点恢复')
        if (user.role === 'guest' && ip) {
          const total = this.db.prepare("SELECT count(*) AS n FROM turns WHERE uid LIKE 'guest-%' AND day=?").get(day).n
          if (total >= Number(process.env.SHUAN_GUEST_DAILY_TOTAL || 1000)) throw new Error('今日游客体验总额度已用完，请明天再试')
          if (!this.rate(`ai:${ip}:${day}`, 100, 2 * 86400_000)) throw new Error('此网络的体验请求过多，请稍后再试')
        }
        this.db.prepare('INSERT INTO turns VALUES(?,?,?)').run(user.id, request, day)
      }
      const remaining = this.remaining(user, day)
      this.db.exec('COMMIT')
      return { duplicate, remaining }
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  release(user, request) { this.db.prepare('DELETE FROM turns WHERE uid=? AND request=?').run(user.id, request) }
  rate(key, limit, duration) {
    const now = Date.now()
    this.db.prepare(`INSERT INTO rates VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET
      count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
      expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END`).run(key, now + duration, now, now)
    return this.db.prepare('SELECT count FROM rates WHERE key=?').get(key).count <= limit
  }
  importEmpty(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('备份格式错误')
    if (!Array.isArray(values.library?.books) || !Array.isArray(values.sessions ?? [])) throw new Error('备份缺少书库或会话列表')
    for (const key of Object.keys(values)) if (!validStorageKey(key)) throw new Error('备份键无效')
    for (const book of values.library.books) {
      if (!book || typeof book.id !== 'string' || typeof book.title !== 'string' || typeof book.cover?.color !== 'string' || typeof book.cover?.glyph !== 'string') throw new Error('书籍记录格式错误')
    }
    for (const field of ['categories', 'annotations']) if (values.library[field] !== undefined && !Array.isArray(values.library[field])) throw new Error('书库字段格式错误')
    for (const session of values.sessions ?? []) {
      if (!session || typeof session.id !== 'string' || typeof session.title !== 'string') throw new Error('会话记录格式错误')
      const events = values[`session:${session.id}:events`]
      if (!Array.isArray(events) || events.some((event) => !event || typeof event.type !== 'string' || typeof event.payload !== 'object' || event.payload === null)) throw new Error('会话事件格式错误')
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (this.read('library').value?.books?.length || this.read('sessions').value?.length) throw new Error('私人空间已有书籍或对话，不能执行首次迁移')
      for (const [key, value] of Object.entries(values)) {
        const version = this.read(key).version + 1
        this.db.prepare('INSERT INTO kv VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,version=excluded.version').run(key, JSON.stringify(value), version)
      }
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  snapshot() { return Object.fromEntries(this.db.prepare('SELECT key,value,version FROM kv').all().map((row) => [row.key, { value: JSON.parse(row.value), version: row.version }])) }
  read(key) {
    const row = this.db.prepare('SELECT value,version FROM kv WHERE key=?').get(key)
    return row ? { value: JSON.parse(row.value), version: row.version } : { value: null, version: 0 }
  }
  write(key, value, expectedVersion) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.read(key)
      if (current.version !== expectedVersion) throw new Error('另一页面已修改此数据，请刷新后重试；本次未覆盖')
      const version = current.version + 1
      this.db.prepare('INSERT INTO kv VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,version=excluded.version').run(key, JSON.stringify(value), version)
      this.db.exec('COMMIT')
      return version
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  close() { this.db.close() }
}

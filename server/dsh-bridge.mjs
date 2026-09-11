#!/usr/bin/env node
/**
 * 书案 · DeepSeek Harness 本地桥（独立自持运行时）
 *
 * 职责：
 *  1. 维护一套**独立于全局 ~/.dsh 的 DSH_HOME**（默认 <项目>/agent/dsh-home），
 *     由书案自己配置模型与独立 API Key，互不干扰；
 *  2. 浏览器无法拉进程，本桥代为 spawn 真实 dsh headless，
 *     把书库元数据摘要 + 管家指令交给模型，回收结构化「动作建议」JSON。
 *
 * 运行：  npm run agent                       # http://127.0.0.1:8790
 * 配置：  首页管家面板 → 齿轮 → 填写目录/模型/独立 API Key → 保存
 * 或直连：POST /config {"home":"./agent/dsh-home","model":"deepseek-v4-flash","apiKey":"sk-..."}
 *
 * 环境：
 *   SHUAN_BRIDGE_PORT   端口（默认 8790）
 *   SHUAN_DSH_HOME      独立 DSH 运行目录（默认 <项目>/agent/dsh-home）
 *   SHUAN_DSH_BIN       dsh bin.js 路径（默认自动探测 npx 缓存）
 *   SHUAN_DSH_STUB=1    内置示例响应，不调模型（联调用）
 *   DEEPSEEK_API_KEY    也可由外层环境提供（不持久化）；优先用配置的独立 key
 */
import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const PORT = Number(process.env.SHUAN_BRIDGE_PORT || 8790)
const STUB = !!process.env.SHUAN_DSH_STUB
const ASK_TIMEOUT = Number(process.env.SHUAN_ASK_TIMEOUT || 180_000)
const ENV_KEY = process.env.DEEPSEEK_API_KEY || ''

function defaultHome() {
  return path.join(process.cwd(), 'agent', 'dsh-home')
}
function resolveHome(hint) {
  if (hint && typeof hint === 'string' && hint.trim()) {
    return path.isAbsolute(hint) ? hint : path.join(process.cwd(), hint)
  }
  return process.env.SHUAN_DSH_HOME || defaultHome()
}

function findBin() {
  if (process.env.SHUAN_DSH_BIN) return process.env.SHUAN_DSH_BIN
  const npxRoot = path.join(os.homedir(), '.npm', '_npx')
  if (fs.existsSync(npxRoot)) {
    for (const c of fs.readdirSync(npxRoot)) {
      const p = path.join(npxRoot, c, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
      if (fs.existsSync(p)) return p
    }
  }
  return ''
}

const BIN = findBin()
const KIND = [
  'tag-books',
  'untag-books',
  'set-category',
  'set-categories',
  'create-category',
  'set-rating',
  'set-progress',
  'add-note',
  'update-note',
  'delete-note',
  'delete-books',
  'library.query',
]

/* ---------- 独立配置 ---------- */

const DEFAULT_MODEL = 'deepseek-v4-flash'

function configFile(home) {
  return path.join(home, '_shuan.json')
}
function loadConfig(home) {
  try {
    return JSON.parse(fs.readFileSync(configFile(home), 'utf8'))
  } catch {
    return { provider: 'deepseek-official', model: DEFAULT_MODEL, apiKey: '' }
  }
}
function saveConfig(home, cfg) {
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(configFile(home), JSON.stringify(cfg, null, 2), { mode: 0o600 })
}
/** 写入独立 DSH 的 settings.yaml，指定默认模型（provider deepseek-official 读 DEEPSEEK_API_KEY） */
function writeSettings(home, cfg) {
  fs.mkdirSync(home, { recursive: true })
  const yaml = `agent-default-model:\n  provider: ${cfg.provider || 'deepseek-official'}\n  model: ${cfg.model || DEFAULT_MODEL}\n  reasoningEffort: high\n`
  fs.writeFileSync(path.join(home, 'settings.yaml'), yaml, { mode: 0o600 })
}

/* ---------- 任务拼装 ---------- */

const ACTION_DOC = `- tag-books / untag-books: {"kind":"tag-books","bookIds":["..."],"tags":["待读"]}
- set-category: {"kind":"set-category","bookIds":["..."],"categoryId":"分类 id"}
- create-category: {"kind":"create-category","name":"分类名","bookIds":["..."]}
- set-rating: {"kind":"set-rating","bookIds":["..."],"rating":4}
- set-progress: {"kind":"set-progress","bookIds":["..."],"progress":0.5}
- add-note: {"kind":"add-note","bookId":"...","quote":"原文摘录","note":"我的笔记","color":"accent|gold|structural"}
- update-note: {"kind":"update-note","noteId":"ann-...","note":"新内容"}
- delete-note: {"kind":"delete-note","noteId":"ann-..."}  ← 删除类
- delete-books: {"kind":"delete-books","bookIds":["..."]}  ← 删除类，风险最高
- library.query: {"kind":"library.query","search":"关键词","filters":[{"field":"rating","op":"gte","value":4}],"join":"and","sort":[{"field":"addedAt","dir":"desc"}],"groupBy":"category"}`

function lineForTool(t) {
  return `- ${t.name}(${Object.keys(t.params || {}).join(', ')})：${t.description}${t.example ? ` 例：${t.example}` : ''}`
}

function buildTask(body) {
  const prompt = String(body.prompt ?? '')
  const ctx = body.context ?? {}
  const tools = Array.isArray(body.tools) ? body.tools : []
  const observations = Array.isArray(body.observations) ? body.observations : []
  const transcript = Array.isArray(body.transcript) ? body.transcript : []
  const step = Number(body.step || 1)

  const books = (ctx.books ?? [])
    .map(
      (b) =>
        `${b.id}｜${b.title}｜${b.author}｜分类:${b.categoryName}｜${b.format}｜标签:${(b.tags || []).join('/') || '无'}｜` +
        `${b.rating ? `${b.rating}星` : ''}｜` +
        `${b.progress >= 1 ? '读完' : b.progress > 0 ? `在读${Math.round(b.progress * 100)}%` : '未读'}｜` +
        `${b.publishedYear ? `${b.publishedYear}年` : ''}｜${b.publisher || ''}｜${b.noteCount ? `批注${b.noteCount}` : ''}｜` +
        `${b.wordCount ? `${b.wordCount}字` : ''}${b.hasContent ? '/有正文' : '/无正文'}`,
    )
    .join('\n')

  const notes = (ctx.notes ?? [])
    .map((n) => `${n.id}｜《${n.bookTitle}》｜${n.quote}${n.note ? `｜笔记：${n.note}` : ''}`)
    .join('\n')

  const categories = (ctx.categories ?? []).map((c) => `${c.id}｜${c.name}`).join('\n')
  const stats = JSON.stringify(ctx.stats ?? {}, null, 0)
  const ui = JSON.stringify(ctx.ui ?? {}, null, 0)

  const history = transcript
    .map((m) => `${m.role === 'user' ? '用户' : m.role === 'assistant' ? '你' : m.role === 'tool' ? '工具' : '系统'}：${String(m.text).slice(0, 1200)}`)
    .join('\n')
  const obs = observations
    .map((o) => `[${o.name}]${o.ok ? '' : '(失败)'}\n${String(o.content).slice(0, 3000)}`)
    .join('\n\n')

  return `你是「书案」阅读工作台的读书管家，替用户在书库之上做理解、规划与管理。

## 你的能力
1. **工具**：你可以要求调用下面的只读工具去查书库（书库数据在书案的浏览器里，只有通过工具才能读到）。需要事实时先用工具，不要凭空猜。
2. **动作**：你可以输出结构化动作让书案执行（默认会自动应用，删除类动作会请用户确认），执行结果会回到你这里。
3. 你看不到正文全文，但可以用 book.content 按块分页读取或用 grep 搜索——需要引用原文时请先读。

## 可用工具
${tools.map(lineForTool).join('\n') || '（本轮没有可用工具）'}

## 书库元数据（全字段：id｜书名｜作者｜分类｜格式｜标签｜评分｜进度｜出版年｜出版社｜批注数｜字数）
${books || '（书库为空）'}

## 批注（id｜书｜原文摘录｜我的笔记）
${notes || '（暂无批注）'}

## 分类
${categories || '（无）'}

## 统计
${stats}

## 当前界面状态
${ui}

## 之前的对话
${history || '（无）'}

## 你已经查到的信息（本轮工具结果）
${obs || '（本轮还没调用工具）'}

## 本轮用户消息
${prompt}

## 输出格式
只输出一个 JSON 对象，不要任何多余文字或 markdown 围栏：
{"message":"给用户的简短中文回复","toolCalls":[{"name":"工具名","args":{...}}],"suggestions":[{"kind":"...","title":"动作标题","description":"一句话说明","payload":{...}}]}

- 想先查数据 → 填 toolCalls（可以为空数组），message 写「我去查一下…」这类短句，suggestions 留空；
- 已经查完 / 不需要查 → toolCalls 留空，用 message 给结论，suggestions 放动作；
- 动作 payload 形如：
${ACTION_DOC}
- 这是第 ${step} 步。

## 规则
1. id 只能取自上面给出的集合，绝不编造；书 id、批注 id、分类 id 都要对得上。
2. **只在用户明确要求某个动作时才给 suggestions**。判据如下（必须同时满足才允许给动作）：
   - 用户用了明确的祈使表达：如「帮我建/加/打上/改成/删掉/整理成/标记为」，或「把 X 归到 Y」这类指向具体对象的指令；
   - 动作对象能直接对应用户提到的书 / 批注 / 分类。
   以下情况**一律不要给动作**（suggestions 为空数组，正常回答即可）：
   - 用户只是在提问、查询、评价、闲聊、让你解释或总结；
   - 用户说的是「能不能 / 要不要 / 可以吗 / 你觉得」这类征询；
   - 你自己觉得「顺手整理一下更好」但没有被要求——这属于越界，绝对不要做。
3. 一次最多 3 条建议；删除类（delete-*）与界面跳转类（library.query）必须让用户确认。
4. 需要事实（某本书的字段、某批书的名单、正文内容、批注）时**先用工具**，不要把猜测当结论。
5. 只有**明确意图**时给动作；意图不明确就先问一句（message 里问，suggestions 留空）。"""`
}

/* ---------- 用量：从 DSH 会话日志读取 ---------- */

/** 找本次调用之后写入的会话文件（headless 每次调用新建一个会话） */
function readUsage(home, since) {
  const dir = path.join(home, 'storages', 'session_projcache', 'sessions')
  try {
    const files = fs
      .readdirSync(dir)
      .map((f) => path.join(dir, f))
      .map((f) => ({ f, m: fs.statSync(f).mtimeMs }))
      .filter((x) => x.m >= since - 1500)
      .sort((a, b) => b.m - a.m)
    if (files.length === 0) return null
    const raw = JSON.parse(fs.readFileSync(files[0].f, 'utf8'))
    const rows = raw?.record?.rows ?? {}
    const totals = rows.tokenUsage?.val?.totals ?? null
    const last = rows.tokenUsage?.val?.last?.buckets ?? null
    const breakdown = rows.contextBreakdown?.val ?? null
    const pressure = rows.contextPressure?.val ?? null
    if (!totals && !breakdown) return null
    return {
      // 本会话（= 本次调用）累计
      totals: totals ?? last,
      breakdown: breakdown
        ? {
            systemTokens: breakdown.systemTokens ?? 0,
            toolsTokens: breakdown.toolsTokens ?? 0,
            messageTokens: breakdown.messageTokens ?? 0,
          }
        : null,
      context: pressure
        ? {
            surfaceTokens: pressure.surfaceTokens ?? 0,
            contextWindow: pressure.contextWindow ?? 0,
            pressureTokens: pressure.pressureTokens ?? 0,
          }
        : null,
      sessionFile: path.basename(files[0].f),
    }
  } catch {
    return null
  }
}

/* ---------- 真实调用 ---------- */

function runDsh(task, home, apiKey) {
  return new Promise((resolve) => {
    const env = {
      ...process.env,
      DSH_HOME: home,
      ...(apiKey ? { DEEPSEEK_API_KEY: apiKey } : {}),
    }
    const child = spawn(process.execPath, [BIN, '--profile', 'headless', task], { env, cwd: home })
    let out = ''
    let err = ''
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        child.kill('SIGKILL')
        resolve({ ok: false, error: 'dsh 调用超时', raw: out + err })
      }
    }, ASK_TIMEOUT)
    child.stdout.on('data', (d) => (out += String(d)))
    child.stderr.on('data', (d) => (err += String(d)))
    child.on('error', (e) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve({ ok: false, error: `无法启动 dsh：${e.message}`, raw: '' })
      }
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // dsh：reasoning 走 stderr，最终回答走 stdout —— 优先解析 stdout
      const parsed = extractJson(out) || extractJson(out + '\n' + err)
      if (!parsed) {
        resolve({ ok: false, error: `dsh 退出码 ${code}：无法解析出 JSON`, raw: (out + err).slice(-800) })
        return
      }
      resolve({ ok: true, parsed })
    })
  })
}

function extractJson(text) {
  const i = text.indexOf('{')
  const j = text.lastIndexOf('}')
  if (i < 0 || j <= i) return null
  try {
    return JSON.parse(text.slice(i, j + 1))
  } catch {
    return null
  }
}

function normalize(parsed) {
  const message = typeof parsed?.message === 'string' ? parsed.message.slice(0, 900) : ''
  const toolCalls = Array.isArray(parsed?.toolCalls)
    ? parsed.toolCalls
        .filter((c) => c && typeof c.name === 'string')
        .map((c) => ({ name: c.name, args: c.args && typeof c.args === 'object' ? c.args : {} }))
        .slice(0, 4)
    : []
  const raw = Array.isArray(parsed?.suggestions) ? parsed.suggestions : []
  const suggestions = raw
    .filter((s) => s && KIND.includes(s.kind) && s.payload && typeof s.title === 'string')
    .map((s) => ({
      kind: s.kind,
      title: String(s.title).slice(0, 120),
      description: typeof s.description === 'string' ? s.description.slice(0, 300) : '',
      payload: s.payload,
    }))
    .slice(0, 3)
  return { ok: true, message, suggestions, toolCalls }
}

/* ---------- stub ---------- */

function stubReply(prompt, ctx, body = {}) {
  const step = Number(body.step || 1)
  // 第一步：按意图要求调用工具，演示工具循环
  if (step === 1 && /统计|多少本|缺|检查|批注|总结/.test(prompt)) {
    const call = /批注|笔记/.test(prompt)
      ? { name: 'notes.list', args: { limit: 10 } }
      : /总结/.test(prompt)
        ? { name: 'book.content', args: { id: (ctx?.books ?? [])[0]?.id, limit: 6 } }
        : { name: 'library.stats', args: {} }
    return { message: '（stub）我先查一下书库。', toolCalls: [call], suggestions: [] }
  }
  const philosophy = (ctx?.books ?? []).filter(
    (b) => b.tags?.some((t) => t.includes('哲学')) || (b.categoryName || '').includes('哲学'),
  )
  const suggestions = []
  const untagged = philosophy.filter((b) => !(b.tags?.length > 0))
  if (untagged.length > 0) {
    suggestions.push({
      kind: 'tag-books',
      title: '给哲学类书目补标签（stub）',
      description: `${untagged.length} 本还没有标签`,
      payload: { kind: 'tag-books', bookIds: untagged.map((b) => b.id), tags: ['哲学'] },
    })
  }
  return {
    message: '（stub 桥响应，未调用真实模型）已按规则生成建议。',
    suggestions,
    toolCalls: [],
    usage: { totals: { uncachedInputTokens: 1234, outputTokens: 56, cacheReadTokens: 0, cacheWriteTokens: 0 }, breakdown: null, context: null },
  }
}

/* ---------- HTTP ---------- */

const readBody = (req) =>
  new Promise((resolve) => {
    let s = ''
    req.on('data', (d) => (s += d))
    req.on('end', () => {
      try {
        resolve(JSON.parse(s || '{}'))
      } catch {
        resolve({})
      }
    })
  })

function send(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(JSON.stringify(data))
}

function version() {
  if (STUB) return Promise.resolve('stub')
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, '--version'])
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', () => resolve(out.trim().split('\n')[0] || 'unknown'))
  })
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {})
  const url = new URL(req.url, 'http://localhost')

  if (url.pathname === '/health') {
    const home = resolveHome()
    const cfg = loadConfig(home)
    const apiKey = cfg.apiKey || ENV_KEY
    const ok = STUB ? true : !!BIN && !!apiKey
    const ver = BIN && !STUB ? await version() : ''
    return send(res, 200, {
      ok,
      stub: STUB,
      home,
      bin: BIN || null,
      version: ver,
      model: cfg.model || DEFAULT_MODEL,
      provider: cfg.provider || 'deepseek-official',
      keySet: !!apiKey,
      reason: !BIN ? '未找到 dsh' : !apiKey ? '尚未配置独立 API Key' : '',
    })
  }

  if (url.pathname === '/config' && req.method === 'GET') {
    const home = resolveHome()
    const cfg = loadConfig(home)
    return send(res, 200, {
      home,
      bin: BIN || null,
      stub: STUB,
      provider: cfg.provider || 'deepseek-official',
      model: cfg.model || DEFAULT_MODEL,
      keySet: !!(cfg.apiKey || ENV_KEY),
      hint: 'API Key 仅保存在该独立运行目录的 _shuan.json（0600），不会回传浏览器',
    })
  }

  if (url.pathname === '/config' && req.method === 'POST') {
    const body = await readBody(req)
    const home = resolveHome(body.home)
    const cfg = loadConfig(home)
    if (typeof body.provider === 'string' && body.provider.trim()) cfg.provider = body.provider.trim()
    if (typeof body.model === 'string' && body.model.trim()) cfg.model = body.model.trim()
    if (typeof body.apiKey === 'string' && body.apiKey.trim()) cfg.apiKey = body.apiKey.trim()
    else if (body.clearKey) cfg.apiKey = ''
    saveConfig(home, cfg)
    writeSettings(home, cfg)
    return send(res, 200, {
      ok: true,
      home,
      provider: cfg.provider,
      model: cfg.model,
      keySet: !!(cfg.apiKey || ENV_KEY),
    })
  }

  if (url.pathname === '/ask' && req.method === 'POST') {
    const body = await readBody(req)
    const home = resolveHome()
    const cfg = loadConfig(home)
    const apiKey = cfg.apiKey || ENV_KEY
    if (STUB) {
      const stub = stubReply(body.prompt ?? '', body.context ?? {}, body)
      return send(res, 200, { ...normalize(stub), usage: stub.usage ?? null })
    }
    if (!BIN) return send(res, 500, { ok: false, error: '未找到 dsh（设置 SHUAN_DSH_BIN 或先安装 @deepseek-ai/dsh）' })
    if (!apiKey) {
      return send(res, 400, { ok: false, error: '尚未配置独立 API Key：请在「读书管家 → 设置」里填写，或 POST /config 注入' })
    }
    fs.mkdirSync(home, { recursive: true })
    const task = buildTask(body)
    const startedAt = Date.now()
    const r = await runDsh(task, home, apiKey)
    if (!r.ok) return send(res, 502, { ok: false, error: r.error, raw: r.raw })
    const out = normalize(r.parsed)
    // DSH 会把 tokenUsage / 上下文分解写进会话日志，这里读出来一并回传
    let usage = readUsage(home, startedAt)
    for (let i = 0; i < 3 && !usage; i += 1) {
      await new Promise((r2) => setTimeout(r2, 120))
      usage = readUsage(home, startedAt)
    }
    return send(res, 200, { ...out, usage, modelMs: Date.now() - startedAt })
  }

  return send(res, 404, { ok: false, error: 'not found' })
})

const home0 = resolveHome()
const cfg0 = loadConfig(home0)
if (!STUB) {
  fs.mkdirSync(home0, { recursive: true })
  writeSettings(home0, cfg0) // 启动时同步 settings（模型/推理档位）
}
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[shuan-bridge] DeepSeek Harness 桥已就绪 http://127.0.0.1:${PORT}`)
  console.log(`[shuan-bridge] 独立 DSH_HOME=${home0} | stub=${STUB} | keySet=${!!(cfg0.apiKey || ENV_KEY)}`)
  console.log(`[shuan-bridge] dsh bin=${BIN || '(未找到，设置 SHUAN_DSH_BIN)'}`)
})

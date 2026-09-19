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
 *   SHUAN_DSH_WORKSPACE 会话工作目录（默认 ~/.shuan/workspace，**故意在仓库外**，
 *                       否则 DSH 会顺 .git 找到仓库根的 AGENTS.md 并每轮注入，见 resolveWorkspace）
 *   SHUAN_DSH_BIN       dsh bin.js 路径（默认自动探测 npx 缓存）
 *   SHUAN_DSH_STUB=1    不调模型、不起 dsh，但按真实事件形状跑完一轮（含一次真实工具调用）
 *   DEEPSEEK_API_KEY    也可由外层环境提供（不持久化）；优先用配置的独立 key
 */
import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createDshRuntime } from './dsh-runtime.mjs'

const PORT = Number(process.env.SHUAN_BRIDGE_PORT || 8790)
const STUB = !!process.env.SHUAN_DSH_STUB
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

/**
 * 会话工作目录（`initialize.cwd`），与 DSH_HOME 分开，**且必须在仓库之外**。
 *
 * 为什么不复用 home：DSH 的指令链是「从项目根目录到会话工作目录」的每一层目录
 * （见 @deepseek-ai/dsh-agent-instructions 的说明），项目根靠 `.git` 向上找。
 * home 在仓库内时（默认 `<项目>/agent/dsh-home`），这条链会顺 `.git` 走到仓库根，
 * 把整篇《书案 · 开发规范》AGENTS.md 每一轮都注入读书对话 —— 读书管家因此收到一份
 * 开发规范，白烧上下文，而且它是以 `user/message` 事件的形式混进书案事件流的。
 *
 * 仓库内的任何子目录都不行（`agent/workspace` 也一样）：链找的是 `.git`，不是自己这一层。
 */
function defaultWorkspace() {
  return path.join(os.homedir(), '.shuan', 'workspace')
}
function resolveWorkspace() {
  return process.env.SHUAN_DSH_WORKSPACE || defaultWorkspace()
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
/**
 * 书案的 dsh 覆盖层：换人格 + 关掉与阅读工作台无关的原生工具。
 * 必须传绝对路径 —— 子进程的 cwd 是 DSH_HOME，相对路径会解析错。
 */
const PATCH_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shuan.patch.yml')
/**
 * MCP 服务器脚本：由 dsh 的 mcp-client 按 patch 里的配置以子进程方式拉起，
 * 把书库工具暴露成模型可原生调用的工具（见 server/shuan-mcp.mjs）。
 */
const MCP_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'shuan-mcp.mjs')
/**
 * 前后端契约版本。加路由/改协议时 +1：
 * 2 = /api/prompt + SSE 下行 + /tool-call + /api/tool-result（M2：工具走 MCP）
 * 3 = /api/prompt 走常驻 sdk 会话 + /api/usage（M3/M4：多轮记忆）
 * 前端拿 /health 的 api 与自己的期望比对，旧进程会得到「请重启桥」而不是莫名的 404。
 */
const API_VERSION = 3
/** 单次工具调用的等待上限（浏览器执行 + 回执） */
const TOOL_TIMEOUT_MS = Number(process.env.SHUAN_TOOL_TIMEOUT_MS || 30_000)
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

/* ---------- 用量：从 DSH 会话日志读取 ---------- */

/** 找本次调用之后写入的会话文件（headless 每次调用新建一个会话） */
/** 投影缓存目录：一份会话日志对应一个 JSON，文件名就是 sessionId */
function projCacheDir(home) {
  return path.join(home, 'storages', 'session_projcache', 'sessions')
}

/** 解析一份投影缓存；拿不到任何有用行时返回 null */
function parseUsageFile(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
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
      title: rows.title?.val ?? null,
      sessionFile: path.basename(file),
    }
  } catch {
    return null
  }
}

/**
 * 按 sessionId 精确读用量 —— M3 之后会话是常驻的，sessionId 由书案给出，
 * 因此不再需要「按 mtime 猜哪个文件是本次调用」那种脆弱做法。
 */
function readUsageForSession(home, sessionId) {
  return parseUsageFile(path.join(projCacheDir(home), `${sessionId}.json`))
}

/* ---------- stub：不调模型，但把事件链路真跑一遍 ---------- */

let stubSeq = 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * STUB 模式（SHUAN_DSH_STUB=1）：不启动 dsh、不花 API 额度，
 * 但按 M3 的真实事件形状把一轮跑完——包括一次真实的工具调用
 * （工具仍然由浏览器执行，因此这实际上是一条端到端的冒烟链路）。
 */
async function stubTurn(sessionId, prompt) {
  const say = (type, data) => {
    stubSeq += 1
    broadcast('session.event', { sessionId, event: { type, seq: stubSeq, time: Date.now(), data } })
  }
  broadcast('session.status', { sessionId, status: 'running' })
  say('user/message', { content: [{ type: 'text', text: prompt }] })
  await sleep(120)
  say('assistant/message', {
    turn: 1,
    step: 1,
    message: { content: [{ type: 'text', text: '（stub）我先查一下书库。' }] },
    usage: { inputTokens: 120, outputTokens: 14, cacheReadTokens: 0, totalTokens: 134 },
  })
  const callId = `stub-${Date.now()}`
  say('tool/call', { turn: 1, step: 1, callId, name: 'library.stats', arguments: '{}' })
  const result = await askBrowserTool('library.stats', {})
  say('tool/result', {
    turn: 1,
    step: 1,
    message: {
      source: { kind: 'tool', callId },
      content: [
        {
          type: 'tool-result',
          toolCallId: callId,
          content: [{ type: 'text', text: result.ok ? result.content : String(result.error ?? '') }],
        },
      ],
    },
    ...(result.ok ? {} : { error: { name: 'StubToolError', code: 'STUB' } }),
  })
  await sleep(120)
  say('assistant/message', {
    turn: 1,
    step: 2,
    message: {
      content: [
        {
          type: 'text',
          text: `（stub 桥响应，未调用模型）工具结果已取到：\n${String(result.content ?? result.error ?? '').slice(0, 300)}`,
        },
      ],
    },
    usage: { inputTokens: 210, outputTokens: 64, cacheReadTokens: 0, totalTokens: 274 },
  })
  say('turn/end', { turn: 1, reason: { kind: 'completed' } })
  broadcast('session.status', { sessionId, status: 'idle' })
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

/* ---------- 浏览器下行通道（SSE）与工具回执 ---------- */

/** 已连接的浏览器页面（通常只有一个；用 Set 是为了容忍多标签页） */
const sseClients = new Set()
let sseSeq = 0

function broadcast(event, data) {
  sseSeq += 1
  const frame = `id: ${sseSeq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const client of sseClients) {
    try {
      client.write(frame)
    } catch {
      sseClients.delete(client)
    }
  }
}

/** 在途的工具调用：callId → resolve */
const pendingTools = new Map()
let toolSeq = 0

/* ---------- 常驻 SDK 运行时（M3） ---------- */

let runtime = null

/**
 * 懒启动常驻运行时：一个 `dsh --profile sdk` 子进程服务所有会话，
 * 同一个 sessionId 的第二轮续在同一个 agent 上（这就是多轮记忆）。
 */
function getRuntime() {
  if (runtime) return runtime
  const home = resolveHome()
  const cfg = loadConfig(home)
  runtime = createDshRuntime({
    bin: BIN,
    patchFile: fs.existsSync(PATCH_FILE) ? PATCH_FILE : '',
    home,
    apiKey: cfg.apiKey || ENV_KEY,
    // 会话工作目录：决定 session header、fs 沙箱根与 DSH 的 AGENTS.md 发现链。
    // 故意与 home 分开并放在仓库外，理由见 resolveWorkspace()
    cwd: resolveWorkspace(),
    provider: cfg.provider || 'deepseek-official',
    model: cfg.model || DEFAULT_MODEL,
    reasoningEffort: 'high',
    // 这两个必须由桥传进去：它们是覆盖层里 !!js 读取的值，
    // 桥自身的环境里并没有（原先从 process.env 读 → 空串 → initialize 卡死）
    bridgeUrl: `http://127.0.0.1:${PORT}`,
    mcpScript: fs.existsSync(MCP_SCRIPT) ? MCP_SCRIPT : '',
    log: (m) => console.log(`[shuan-bridge] ${m}`),
  })
  runtime.on('event', ({ sessionId, event }) => broadcast('session.event', { sessionId, event }))
  runtime.on('status', ({ sessionId, status }) => broadcast('session.status', { sessionId, status }))
  runtime.on('exit', ({ code, signal }) =>
    broadcast('bridge.error', {
      message: `dsh sdk 运行时退出（code=${code}${signal ? `, ${signal}` : ''}）；下次提问会自动重启`,
    }),
  )
  return runtime
}

/**
 * 把一个工具调用交给浏览器执行并等回执。
 * 数据在 IndexedDB 里，只有页面能执行，所以这里必须等真实浏览器 ——
 * 页面没连上或超时就返回可读失败，让模型自己纠正，而不是把整轮搞崩。
 */
function askBrowserTool(name, args, timeoutMs = TOOL_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (sseClients.size === 0) {
      resolve({ ok: false, error: '书案页面未连接：没有已打开的书案标签页，无法读取书库' })
      return
    }
    toolSeq += 1
    const callId = `t-${Date.now()}-${toolSeq}`
    const timer = setTimeout(() => {
      pendingTools.delete(callId)
      resolve({ ok: false, error: `工具调用超时（${timeoutMs}ms）：浏览器未在时限内回执` })
    }, timeoutMs)
    pendingTools.set(callId, {
      resolve: (result) => {
        clearTimeout(timer)
        resolve(result)
      },
    })
    console.log(`[shuan-bridge] tool→browser: ${name} (${callId})`)
    broadcast('tool.request', { callId, name, args, timeoutMs })
  })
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
      // 前后端契约版本：前端据此判断「桥是不是旧进程」（旧进程没有 /api/prompt 与 SSE）
      api: API_VERSION,
      // 覆盖层接线状态：改完 yml 忘了重启桥时，这里能一眼看出来
      patch: { path: PATCH_FILE, present: fs.existsSync(PATCH_FILE) },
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

  /* ---------- 浏览器下行通道：工具调用请求由此推送 ---------- */
  if (url.pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    })
    res.write(': shuan-bridge stream\n\n')
    sseClients.add(res)
    console.log(`[shuan-bridge] 浏览器已连接 SSE（当前 ${sseClients.size} 个）`)
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        /* 连接已断，close 会清理 */
      }
    }, 15_000)
    req.on('close', () => {
      clearInterval(keepAlive)
      sseClients.delete(res)
      console.log(`[shuan-bridge] 浏览器断开 SSE（剩 ${sseClients.size} 个）`)
    })
    return
  }

  /* ---------- 浏览器回执工具结果 ---------- */
  if (url.pathname === '/api/tool-result' && req.method === 'POST') {
    const body = await readBody(req)
    const callId = String(body.callId ?? '')
    const pending = pendingTools.get(callId)
    if (!pending) return send(res, 404, { ok: false, error: '未知或已超时的 callId' })
    pendingTools.delete(callId)
    pending.resolve({
      ok: body.ok !== false,
      content: String(body.content ?? ''),
      error: body.error ? String(body.error) : '',
    })
    return send(res, 200, { ok: true })
  }

  /* ---------- MCP 子进程转发的工具调用 ---------- */
  if (url.pathname === '/tool-call' && req.method === 'POST') {
    const body = await readBody(req)
    const name = String(body.name ?? '')
    if (!name) return send(res, 400, { ok: false, error: '缺少工具名' })
    const result = await askBrowserTool(name, body.args ?? {})
    return send(res, 200, result)
  }

  /* ---------- 主路径（M3）：常驻会话，一轮只提交一次，事件实时下发 ---------- */
  if (url.pathname === '/api/prompt' && req.method === 'POST') {
    const body = await readBody(req)
    const sessionId = String(body.sessionId ?? '').trim()
    const prompt = String(body.prompt ?? '').trim()
    const home = resolveHome()
    const cfg = loadConfig(home)
    const apiKey = cfg.apiKey || ENV_KEY
    if (!sessionId) return send(res, 400, { ok: false, error: '缺少 sessionId' })
    if (!prompt) return send(res, 400, { ok: false, error: '空提示' })
    if (!BIN) return send(res, 500, { ok: false, error: '未找到 dsh（设置 SHUAN_DSH_BIN 或先安装 @deepseek-ai/dsh）' })
    if (!apiKey) {
      return send(res, 400, { ok: false, error: '尚未配置独立 API Key：请在「读书管家 → 设置」里填写，或 POST /config 注入' })
    }
    fs.mkdirSync(home, { recursive: true })
    const startedAt = Date.now()
    console.log(`[shuan-bridge] prompt: session=${sessionId} <${prompt.length} 字符>${STUB ? ' (stub)' : ''}`)
    if (STUB) {
      await stubTurn(sessionId, prompt)
      return send(res, 200, { ok: true, completed: true, error: '', modelMs: Date.now() - startedAt })
    }
    try {
      const turn = await getRuntime().prompt(sessionId, prompt)
      return send(res, 200, {
        ok: true,
        completed: turn.ok,
        // 本轮失败（模型报错 / 超时）时说明原因；事件流里已能看到 error 与 turn/end
        error: turn.ok ? '' : String(turn.error ?? '本轮未正常结束'),
        modelMs: Date.now() - startedAt,
      })
    } catch (error) {
      return send(res, 502, { ok: false, error: String(error?.message ?? error) })
    }
  }

  /* ---------- 会话级用量与上下文分解（读 DSH 投影缓存，按 sessionId 精确取） ---------- */
  if (url.pathname === '/api/usage') {
    const sessionId = String(url.searchParams.get('sessionId') ?? '').trim()
    if (!sessionId) return send(res, 400, { ok: false, error: '缺少 sessionId' })
    const usage = readUsageForSession(resolveHome(), sessionId)
    return send(res, 200, { ok: true, usage })
  }

  return send(res, 404, {
    ok: false,
    error: `not found: ${req.method} ${url.pathname}（桥当前 API 版本 ${API_VERSION}；若前端在打 /api/prompt 而这里返回 404，说明桥是旧进程，重启 npm run agent）`,
  })
})

const home0 = resolveHome()
const workspace0 = resolveWorkspace()
const cfg0 = loadConfig(home0)
// 子进程的 cwd 就是它，缺失会让 spawn 直接失败；权限问题也要说清楚是哪个目录
try {
  fs.mkdirSync(workspace0, { recursive: true })
} catch (error) {
  console.error(`[shuan-bridge] 无法创建会话 workspace：${workspace0}`)
  console.error(`[shuan-bridge] ${error?.message ?? error}`)
  console.error('[shuan-bridge] 用 SHUAN_DSH_WORKSPACE 指向一个可写目录（默认 ~/.shuan/workspace）')
  process.exit(1)
}
if (!STUB) {
  fs.mkdirSync(home0, { recursive: true })
  writeSettings(home0, cfg0) // 启动时同步 settings（模型/推理档位）
}
// 端口占用是最常见的启动失败：说清楚原因与处置，别让它只留一段堆栈
// （配合 `node --watch` 时进程不会退出、只停在「等待文件变化」，更容易被误读成挂死）
server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`[shuan-bridge] 端口 ${PORT} 已被占用：多半是上一个桥进程还在跑。先停掉它再启动：`)
    console.error(`[shuan-bridge]   lsof -nP -iTCP:${PORT} -sTCP:LISTEN -t | xargs kill`)
  } else {
    console.error('[shuan-bridge] 启动失败：', error)
  }
  process.exit(1)
})

// 桥退出（含 --watch 重启）时收掉常驻运行时，避免留下孤儿进程
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void runtime?.stop().finally(() => process.exit(0))
  })
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[shuan-bridge] DeepSeek Harness 桥已就绪 http://127.0.0.1:${PORT}（API v${API_VERSION}）`)
  console.log(`[shuan-bridge] 独立 DSH_HOME=${home0} | stub=${STUB} | keySet=${!!(cfg0.apiKey || ENV_KEY)}`)
  console.log(`[shuan-bridge] 会话 workspace=${workspace0}`)
  console.log(`[shuan-bridge] dsh bin=${BIN || '(未找到，设置 SHUAN_DSH_BIN)'}`)
  console.log(
    `[shuan-bridge] 覆盖层 patch=${PATCH_FILE} ${fs.existsSync(PATCH_FILE) ? '已接线' : '⚠️ 未找到，本轮不会传 --patch'}`,
  )
  // 一眼判断「改完桥代码要不要手动重启」：之前只能靠猜
  const watching = process.execArgv.includes('--watch') || process.execArgv.some((a) => a.startsWith('--watch-'))
  console.log(
    `[shuan-bridge] 自动重启=${watching ? '开（改本文件会自动加载）' : '关（改完桥代码需手动重启；用 npm run agent 启动即为开）'}`,
  )
})

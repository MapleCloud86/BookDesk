/**
 * 书案 · DSH 常驻会话运行时（M3）
 *
 * M2 之前每轮用户消息都要 spawn 一次 `dsh --profile headless`，会话用完即弃 ——
 * 模型不记得上一轮，用量只能靠按 mtime 猜投影缓存文件。
 * M3 换成**一个常驻的 `dsh --profile sdk`**（stdio 换行分隔 JSON-RPC）：
 *
 *   initialize                    握手（provider/model/cwd 在这里定死）
 *   session/prompt {sessionId}    提交一轮；**调用方指定 sessionId，未知 id 懒创建**
 *   shutdown                      退出
 *   通知 session.event            每条落库事件（含真实 tool/call、tool/result、usage）
 *   通知 session.status           idle / running
 *
 * 于是「同一个 sessionId 多轮」得到的是同一个 agent —— 这就是多轮记忆的来源。
 * 协议层手写（与 server/shuan-mcp.mjs 同样的取舍：零依赖、只需要用到的几个方法）。
 *
 * **`home`（DSH_HOME，运行状态）与 `cwd`（会话工作目录）是两回事**：前者装 profiles /
 * settings / 会话日志 / 独立 Key，后者决定会话 header、fs 沙箱根，以及 DSH 的指令链
 * （「从项目根目录到会话工作目录」逐层找 AGENTS.md，项目根靠 `.git` 向上找）。
 * 调用方必须把 `cwd` 放在仓库之外，否则仓库根的 AGENTS.md 会被每轮注入 —— 见桥的
 * resolveWorkspace()。
 *
 * 已知限制：SDK 服务的 createSession 只 create，不读持久历史，
 * 因此**桥重启后同一个 sessionId 会是全新的 agent**（书案 UI 的历史仍在，只是模型不再记得）。
 * 换成别的 workspace 目录同理（会话按 workspace 分目录存放）。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const HANDSHAKE_TIMEOUT_MS = 30_000
const TURN_TIMEOUT_MS = Number(process.env.SHUAN_TURN_TIMEOUT_MS || 300_000)

export function createDshRuntime({
  bin,
  patchFile,
  home,
  apiKey,
  cwd,
  provider,
  model,
  reasoningEffort,
  /**
   * MCP 服务器脚本与其要回连的桥地址。
   * **必须由调用方传入，不能从 process.env 读**：这两个变量原先只由桥注入给
   * headless 子进程，桥自身并没有；从 process.env 读会得到空串，
   * 子进程被以 `node <空>` 启动（node 会把 stdin 当脚本执行），
   * 表现为配置树装载卡死、`initialize 超时`。
   */
  mcpScript,
  bridgeUrl,
  log,
}) {
  const say = log || (() => {})
  /** 子进程 stderr 的尾部：握手失败时把它带进错误信息，否则只能看到一个「超时」 */
  let stderrTail = ''
  const noteStderr = (text) => {
    stderrTail = `${stderrTail}${text}`.slice(-800)
  }
  let child = null
  let buffer = ''
  let seq = 0
  let childExited = false
  const calls = new Map() // JSON-RPC id → {resolve, reject, timer}
  const turns = new Map() // sessionId → {resolve, timer}
  const listeners = { event: new Set(), status: new Set(), exit: new Set() }

  function on(kind, fn) {
    listeners[kind].add(fn)
    return () => listeners[kind].delete(fn)
  }
  function emit(kind, payload) {
    for (const fn of listeners[kind]) {
      try {
        fn(payload)
      } catch (error) {
        say(`listener(${kind}) 抛错：${String(error?.message ?? error)}`)
      }
    }
  }

  function write(msg) {
    if (!child || childExited) return false
    child.stdin.write(`${JSON.stringify(msg)}\n`)
    return true
  }

  function call(method, params, timeoutMs = 30_000) {
    return new Promise((resolve, reject) => {
      if (!write({ jsonrpc: '2.0', id: ++seq, method, params })) {
        reject(new Error('dsh sdk 运行时未就绪'))
        return
      }
      const id = seq
      const timer = setTimeout(() => {
        calls.delete(id)
        reject(new Error(`${method} 超时（${timeoutMs}ms）`))
      }, timeoutMs)
      calls.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
    })
  }

  function handleMessage(msg) {
    // 响应
    if (msg.id !== undefined && msg.method === undefined) {
      const waiter = calls.get(msg.id)
      if (!waiter) return
      calls.delete(msg.id)
      if (msg.error) waiter.reject(new Error(String(msg.error.message ?? 'JSON-RPC 错误')))
      else waiter.resolve(msg.result)
      return
    }
    // 通知
    const params = msg.params ?? {}
    switch (msg.method) {
      case 'session.event': {
        const { sessionId, event } = params
        emit('event', { sessionId, event })
        // 一轮的结束以 turn/end 为准（headless 也是这么判定的）
        if (event?.type === 'turn/end') settleTurn(sessionId, event)
        break
      }
      case 'session.status':
        emit('status', { sessionId: params.sessionId, status: params.status })
        break
      case 'subagent.started':
      case 'subagent.finished':
        say(`subagent ${msg.method === 'subagent.started' ? '启动' : '结束'}（${params.childSessionId ?? '?'}）`)
        break
      default:
        break
    }
  }

  function settleTurn(sessionId, event) {
    const pendingTurn = turns.get(sessionId)
    if (!pendingTurn) return
    turns.delete(sessionId)
    clearTimeout(pendingTurn.timer)
    const reason = event?.data?.reason ?? { kind: 'completed' }
    if (reason.kind === 'completed') pendingTurn.resolve({ ok: true, reason })
    else {
      const detail = reason.error ? `${reason.error.code}: ${reason.error.message}` : reason.kind
      pendingTurn.resolve({ ok: false, reason, error: detail })
    }
  }

  function failAll(error) {
    for (const [, waiter] of calls) waiter.reject(error)
    calls.clear()
    for (const [, turn] of turns) {
      clearTimeout(turn.timer)
      turn.resolve({ ok: false, error: String(error?.message ?? error) })
    }
    turns.clear()
  }

  function handleExit(code, signal) {
    childExited = true
    child = null
    failAll(new Error(`dsh sdk 运行时已退出（code=${code}${signal ? `, signal=${signal}` : ''}）`))
    emit('exit', { code, signal })
  }

  async function start() {
    if (child && !childExited) return
    const env = {
      ...process.env,
      DSH_HOME: home,
      DSH_TELEMETRY_DISABLED: '1',
      ...(bridgeUrl ? { SHUAN_BRIDGE_URL: bridgeUrl } : {}),
      ...(mcpScript ? { SHUAN_MCP_SCRIPT: mcpScript } : {}),
      // 不继承启动终端里的个人 Key，桥只传书案配置或专用环境变量。
      DEEPSEEK_API_KEY: apiKey || '',
    }
    if (!mcpScript) {
      say('⚠️ 未拿到 MCP 脚本路径：覆盖层里的 mcp__shuan__* 工具将不可用（检查 server/shuan-mcp.mjs 是否存在）')
    } else if (!existsSync(mcpScript)) {
      say(`⚠️ MCP 脚本不存在：${mcpScript} —— 覆盖层里的工具将不可用`)
    }
    const args = [bin, '--profile', 'sdk']
    if (patchFile) args.push('--patch', patchFile)
    childExited = false
    buffer = ''
    child = spawn(process.execPath, args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    // stdout 是协议专用：任何日志都必须走 stderr
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk)
      let idx
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (!line || !line.startsWith('{')) continue
        try {
          handleMessage(JSON.parse(line))
        } catch (error) {
          say(`无法解析 sdk 帧：${String(error?.message ?? error)}`)
        }
      }
    })
    child.stderr.on('data', (chunk) => {
      const text = String(chunk)
      noteStderr(text)
      const trimmed = text.trim()
      if (trimmed) say(`[sdk] ${trimmed.slice(0, 400)}`)
    })
    child.on('error', (error) => handleExit(null, `spawn: ${error.message}`))
    child.on('close', (code, signal) => handleExit(code, signal))

    try {
      await call(
        'initialize',
        { cwd, provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) },
        HANDSHAKE_TIMEOUT_MS,
      )
    } catch (error) {
      const detail = stderrTail.trim()
      throw new Error(
        `${String(error?.message ?? error)}${detail ? `\n子进程 stderr 尾部：\n${detail.slice(-500)}` : ''}`,
      )
    }
    say(`sdk 运行时就绪（${provider}/${model}，cwd=${cwd}）`)
  }

  /** 提交一轮并等它结束。同一个 sessionId 的第二轮会续在同一个 agent 上。 */
  async function prompt(sessionId, text, timeoutMs = TURN_TIMEOUT_MS) {
    await start()
    if (turns.has(sessionId)) throw new Error(`该会话已有一轮在进行中：${sessionId}`)
    const done = new Promise((resolve) => {
      const timer = setTimeout(() => {
        turns.delete(sessionId)
        resolve({ ok: false, error: `本轮超时（${timeoutMs}ms）` })
      }, timeoutMs)
      turns.set(sessionId, { resolve, timer })
    })
    try {
      await call('session/prompt', {
        sessionId,
        contentBlocks: [{ type: 'text', text }],
      })
    } catch (error) {
      const pendingTurn = turns.get(sessionId)
      if (pendingTurn) {
        turns.delete(sessionId)
        clearTimeout(pendingTurn.timer)
      }
      throw error
    }
    return done
  }

  async function stop() {
    if (!child || childExited) return
    try {
      await call('shutdown', undefined, 5000)
    } catch {
      /* 进程可能已不在，下面照样收尾 */
    }
    try {
      child?.kill('SIGTERM')
    } catch {
      /* ignore */
    }
  }

  return { on, start, prompt, stop, get running() { return !!child && !childExited } }
}

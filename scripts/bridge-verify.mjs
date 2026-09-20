/* 桥冒烟验收：不花 API 额度，但把 M2–M4 的接线全部走一遍。
   用法：node scripts/bridge-verify.mjs

   为什么需要它：这条链路的 bug 往往是「接线错了」而不是「逻辑错了」——
   例如 dsh-runtime 曾从 process.env 读 MCP 脚本路径，而桥自己并没有导出这两个变量，
   于是覆盖层里的 !!js 解析成空串、MCP 子进程被以 `node <空>` 启动、
   整个配置树装载卡死，最终只看到一个 `initialize 超时（30000ms）`。
   手工起桥验证时如果先把环境变量设好，恰好会把这类问题掩盖掉 —— 所以交给自己起桥的脚本。

   做法：临时 DSH_HOME + 临时会话 workspace + 伪造的 API Key（模型调用必然失败，因此零成本），
   断言：桥就绪且 API v3 → 常驻会话能握手 → MCP 子进程挂上（日志里有就绪行）
        → 一轮请求在秒级返回，且失败原因是 AUTH 而不是 initialize 超时。
   发现问题以非零码退出，并停止子进程；临时诊断目录保留，不递归删除。 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import net from 'node:net'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'

async function freePort() {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}
const PORT = Number(process.env.SHUAN_VERIFY_PORT || await freePort())
const BASE = `http://127.0.0.1:${PORT}`
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const home = mkdtempSync(join(tmpdir(), 'shuan-verify-'))
// 会话 workspace 也压进临时目录：它的默认值在用户家目录（~/.shuan/workspaces/<项目标识>，
// 故意放在仓库外，见桥的 resolveWorkspace），验收脚本不许碰用户数据
const workspace = join(home, 'workspace')

let log = ''
const bridge = spawn(process.execPath, ['server/dsh-bridge.mjs'], {
  env: {
    ...process.env,
    SHUAN_BRIDGE_PORT: String(PORT),
    SHUAN_DSH_HOME: home,
    SHUAN_DSH_WORKSPACE: workspace,
    SHUAN_DSH_BIN: '',
    SHUAN_DSH_STUB: '',
    SHUAN_DEEPSEEK_API_KEY: 'sk-invalid-verify', // 假的：只验证接线，不烧额度
    DEEPSEEK_API_KEY: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
const closed = once(bridge, 'close')
bridge.stdout.on('data', (d) => (log += String(d)))
bridge.stderr.on('data', (d) => (log += String(d)))

const problems = []
const ok = (label, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`)
  if (!cond) problems.push(label)
}

try {
  /* 1. 桥就绪 */
  let health = null
  for (let i = 0; i < 60; i += 1) {
    try {
      health = await (await fetch(`${BASE}/health`)).json()
      break
    } catch {
      await wait(200)
    }
  }
  ok('桥就绪', !!health?.ok, health ? `api=${health.api} stub=${health.stub}` : '无响应')
  ok('使用本次验收的独立目录', health?.home === home)
  ok('程序来自项目依赖', health?.bin === join(PROJECT_ROOT, 'node_modules/@deepseek-ai/dsh/lib/bin.js'))
  ok('API 版本为 3（前端要求）', health?.api === 3)
  ok('覆盖层已接线', health?.patch?.present === true)
  ok('会话 workspace 已生效', log.includes(`会话 workspace=${workspace}`), workspace)

  /* 2. 一轮请求：不花额度，但会真实走 常驻会话握手 + MCP 装载 */
  const t0 = Date.now()
  const res = await fetch(`${BASE}/api/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 's-verify', prompt: '你好' }),
  })
  const data = await res.json().catch(() => null)
  const secs = (Date.now() - t0) / 1000
  ok('一轮在秒级返回（不是 30s 握手超时）', secs < 15, `${secs.toFixed(1)}s`)
  ok('握手成功（失败原因是 AUTH 而非 initialize 超时）', !!data && /AUTH|Authentication|401/i.test(String(data.error ?? '')), String(data?.error ?? '').slice(0, 80))

  await wait(300)
  ok('MCP 子进程已挂上', /\[shuan-mcp\] 就绪：桥=http:\/\/127\.0\.0\.1:\d+，工具 \d+ 个/.test(log))
  ok('常驻会话运行时就绪', /sdk 运行时就绪/.test(log))
  ok('没有残留告警', !/⚠️/.test(log), (/⚠️.*/.exec(log) ?? [''])[0].slice(0, 100))
} finally {
  bridge.kill('SIGTERM')
  const timeout = setTimeout(() => bridge.kill('SIGKILL'), 8000)
  const [code] = await closed
  clearTimeout(timeout)
  ok('运行时启动后桥正常退出', code === 0)
  console.log(`诊断目录保留：${home}`)
}

if (problems.length) {
  console.log(`\n✗ 桥冒烟验收不通过（${problems.length} 项）：${problems.join('、')}`)
  console.log('\n--- 桥日志尾部 ---\n' + log.trim().split('\n').slice(-12).join('\n'))
  process.exit(1)
}
console.log('\n✓ 桥接线完好：常驻会话 + MCP + 覆盖层')

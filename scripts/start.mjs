/* 书案 · 统一启动：任一服务退出就停止另一服务，避免留下半套环境。 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { PROJECT_ROOT, resolveDshPaths } from '../server/dsh-paths.mjs'

console.log('[书案] 当前为本地模式：不显示 Web 登录入口和游客额度。')
console.log('[书案] 体验 Web 模式：先执行 npm run build，再配置主人账号并运行 npm run start:web；默认地址 http://127.0.0.1:8787。')

if (!process.env.SHUAN_DSH_STUB && !resolveDshPaths().bin) {
  console.error('[书案] 未找到项目 DSH，请在项目目录执行 npm ci；如配置了 SHUAN_DSH_BIN，请检查该文件。')
  process.exit(1)
}

const children = new Set()
let stopping = false
let exitCode = 0
let forceTimer
function stop(code) {
  if (stopping) return
  stopping = true
  exitCode = code
  for (const child of children) child.kill('SIGTERM')
  forceTimer = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL')
  }, 8000)
  forceTimer.unref()
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))

for (const [name, args] of [
  ['桥', [join(PROJECT_ROOT, 'server/dsh-bridge.mjs')]],
  ['前端', [join(PROJECT_ROOT, 'node_modules/vite/bin/vite.js'), ...process.argv.slice(2)]],
]) {
  const child = spawn(process.execPath, args, { cwd: PROJECT_ROOT, stdio: 'inherit' })
  children.add(child)
  child.on('error', (error) => {
    console.error(`[书案] ${name}启动失败：${error.message}`)
    stop(1)
  })
  child.on('close', (code) => {
    children.delete(child)
    if (!stopping) {
      console.error(`[书案] ${name}已退出，正在停止其他服务。`)
      stop(code || 1)
    }
    if (!children.size) {
      clearTimeout(forceTimer)
      process.exitCode = exitCode
    }
  })
}

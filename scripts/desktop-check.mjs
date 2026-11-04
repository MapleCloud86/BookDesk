/* R12 桌面能力边界；守卫必须针对可观察的错误写法给出失败。 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
export function checkDesktop(root, overrides = {}) {
  const errors = []
  const read = (path) => overrides[path] ?? readFileSync(join(root, path), 'utf8')
  const main = read('desktop/main.cjs'), preload = read('desktop/preload.cjs')
  for (const [option, expected] of [['nodeIntegration', 'false'], ['contextIsolation', 'true'], ['sandbox', 'true'], ['webSecurity', 'true']]) {
    if (!main.includes(`${option}: ${expected}`) || main.includes(`${option}: ${expected === 'true' ? 'false' : 'true'}`)) errors.push(`R12 桌面页面必须固定 ${option}: ${expected}`)
  }
  if (!main.includes('authorized(event)') || !main.includes('event.senderFrame !== window.webContents.mainFrame')) errors.push('R12 桌面 IPC 必须验证主窗口及主 frame')
  const exposed = preload.slice(preload.indexOf('contextBridge.exposeInMainWorld'))
  if (/invoke:\s*ipcRenderer|send:\s*ipcRenderer|ipcRenderer\s*[,}]|require\s*[,}]/.test(exposed)) errors.push('R12 preload 不得暴露任意 IPC 或 require')
  if (/bypassCSP:\s*true/.test(main) || !main.includes("url.host !== 'app'")) errors.push('R12 应用协议必须限制来源且保留 CSP')
  const runtime = read('desktop/runtime.mjs')
  if (!runtime.includes("req.headers['x-shuan-desktop-token'] !== token") || !runtime.includes("'X-Shuan-Bridge-Token': token")) errors.push('R12 桌面回环入口和桥必须使用本进程访问凭据')
  for (const path of ['desktop/store.mjs', 'desktop/replica.mjs', 'desktop/sync.mjs', 'desktop/native/CloudSync.swift', 'desktop/electron-builder.cjs', 'scripts/desktop-verify.mjs', 'scripts/cloud-helper-verify.mjs']) {
    if (!existsSync(join(root, path))) errors.push(`R12 桌面资源缺失：${path}`)
  }
  const pkg = JSON.parse(read('package.json'))
  for (const command of ['desktop', 'verify:desktop', 'verify:sync', 'package:mac', 'build:cloud']) if (!pkg.scripts[command]) errors.push(`R12 缺少桌面命令：${command}`)
  if (pkg.main !== 'desktop/main.cjs') errors.push('R12 桌面入口必须与打包入口一致')
  return errors
}

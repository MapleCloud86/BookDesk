/* 从空目录、空 npm 缓存验收；禁止向 DeepSeek registry 请求，避免个人缓存掩盖缺包。 */
import { cpSync, copyFileSync, appendFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { PROJECT_ROOT } from '../server/dsh-paths.mjs'
import { checkVendoredDsh } from './vendor-dsh-check.mjs'

const check = checkVendoredDsh(PROJECT_ROOT)
if (check.errors.length) throw new Error(check.errors.join('\n'))
const root = mkdtempSync(join(tmpdir(), 'shuan-vendor-verify-'))
for (const file of ['package.json', 'package-lock.json', '.npmrc']) copyFileSync(join(PROJECT_ROOT, file), join(root, file))
for (const dir of ['vendor', 'server', 'scripts']) cpSync(join(PROJECT_ROOT, dir), join(root, dir), { recursive: true })
appendFileSync(join(root, '.npmrc'), '\n@deepseek-ai:registry=http://127.0.0.1:9/\n')

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, npm_config_cache: join(root, 'npm-cache') } })
    child.on('error', reject)
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`${command} 退出码 ${code}`)))
  })
}
console.log(`全新安装目录（保留供诊断）：${root}`)
await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'])
await run(process.execPath, ['scripts/bridge-verify.mjs'])
console.log(`✓ ${check.count} 个内置组件：空缓存安装、禁止 DeepSeek 下载、真实 SDK/MCP 启动通过`)

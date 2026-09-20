/* 书案 · DSH 项目路径：安装来源与启动目录无关，个人缓存不参与解析。 */
import { createHash } from 'node:crypto'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROJECT_ROOT = realpathSync(fileURLToPath(new URL('..', import.meta.url)))

export function resolveDshPaths({ env = process.env, projectRoot = PROJECT_ROOT } = {}) {
  const root = existsSync(projectRoot) ? realpathSync(projectRoot) : path.resolve(projectRoot)
  const projectId = createHash('sha256').update(root).digest('hex').slice(0, 16)
  const fromProject = (value) => path.resolve(root, value)
  const candidate = fromProject(env.SHUAN_DSH_BIN || 'node_modules/@deepseek-ai/dsh/lib/bin.js')
  let bin = ''
  try {
    if (statSync(candidate).isFile()) bin = candidate
  } catch { /* 缺失时交给桥提供可操作提示，绝不回退全局程序。 */ }
  return {
    bin,
    home: fromProject(env.SHUAN_DSH_HOME || 'agent/dsh-home'),
    // 仓库外避免加载开发 AGENTS.md；路径摘要避免同名项目共享模型工作区。
    workspace: env.SHUAN_DSH_WORKSPACE
      ? fromProject(env.SHUAN_DSH_WORKSPACE)
      : path.join(homedir(), '.shuan', 'workspaces', projectId),
  }
}

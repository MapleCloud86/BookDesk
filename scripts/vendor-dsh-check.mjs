/* 内置 DSH 守卫：防止只提交启动壳，或锁文件又退回远端下载。 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

export function checkVendoredDsh(root) {
  const errors = []
  const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'))
  const manifest = read('vendor/dsh/manifest.json')
  const pkg = read('package.json')
  const lock = read('package-lock.json')
  const byName = new Map(manifest.packages.map((item) => [item.name, item]))
  const expectedMain = 'file:vendor/dsh/packages/dsh'
  if (pkg.dependencies['@deepseek-ai/dsh'] !== expectedMain) errors.push('DSH 入口必须来自仓库内发布代码')
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })
  for (const item of manifest.packages) {
    const actual = read(`${item.path}/package.json`)
    if (actual.name !== item.name || actual.version !== item.version) errors.push(`${item.name} 包名或版本与清单不符`)
    if (!item.files.LICENSE) errors.push(`${item.name} 缺少上游许可证`)
    if (pkg.overrides?.[item.name] !== `file:${item.path}`) errors.push(`${item.name} 未固定为仓库内来源`)
    const packageRoot = join(root, item.path)
    const actualPaths = files(packageRoot).map((path) => relative(packageRoot, path).split('\\').join('/')).sort()
    if (JSON.stringify(actualPaths) !== JSON.stringify(Object.keys(item.files).sort())) errors.push(`${item.name} 文件列表与清单不符`)
    for (const [file, expected] of Object.entries(item.files)) {
      const hash = createHash('sha256').update(readFileSync(join(packageRoot, file))).digest('hex')
      if (hash !== expected) errors.push(`${item.path}/${file} 与原始发布文件不符`)
    }
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const name of Object.keys(actual[field] ?? {})) {
        if (name.startsWith('@deepseek-ai/') && !byName.has(name)) errors.push(`${item.name} 仍缺少组件 ${name}`)
      }
    }
  }
  for (const [path, entry] of Object.entries(lock.packages)) {
    const match = /(?:^|\/)node_modules\/(@deepseek-ai\/[^/]+)$/.exec(path)
    if (!match) continue
    const item = byName.get(match[1])
    if (!item || entry.resolved !== `file:${item.path}` || entry.version !== item.version) errors.push(`${path} 锁文件未固定到正确的内置版本`)
  }
  return { count: manifest.packages.length, errors }
}

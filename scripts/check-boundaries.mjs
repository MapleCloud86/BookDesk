#!/usr/bin/env node
/* ============================================================
   书案 · 模块边界校验（挂进 npm run build）

   规则（模块 = src/modules/<name> 与 src/platform、src/app）：
     R1 平台层不认识业务：src/platform/** 不得 import src/modules/** 或 src/app/**
     R2 模块之间只能走对方端口：跨模块 import 必须是 '@/modules/<other>'（或 ports.ts 声明的入口），
        不允许 '@/modules/<other>/<内部文件>'
     R3 依赖白名单：只有下表登记的边才允许
     R4 只有 src/main.tsx 与 src/app/** 可以 import src/app/**
     R5 模块之间不得成环（强连通分量必须为空；迁移期豁免见 EXCEPTIONS）
     R6 能力元数据单一事实源：桥的 KIND 白名单必须与 ACTION_SCOPE 完全一致

   用法：node scripts/check-boundaries.mjs   （发现问题时以非零码退出）
   ============================================================ */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve, basename } from 'node:path'

const ROOT = resolve(new URL('..', import.meta.url).pathname)
const SRC = join(ROOT, 'src')

/** 依赖白名单：模块 → 允许依赖的模块 */
const ALLOWED = {
  library: ['notes', 'platform'],
  notes: ['library', 'reading', 'platform'], // 迁移期：面板读 library 的批注、reading 的文档
  reading: ['library', 'notes', 'platform'],
  chat: ['agent', 'library', 'notes', 'platform'],
  agent: ['library', 'notes', 'platform'],
}

/**
 * 迁移期豁免（每条都要写清理由与消除条件；脚本会打印出来，避免悄悄腐化）
 */
const EXCEPTIONS = [
  {
    from: 'library',
    to: 'notes',
    reason: '图书模块引用 Annotation 类型（批注实体归 notes 所有）；notes 落地后由 NotesPort 取代',
  },
  {
    from: 'notes',
    to: 'library',
    reason: '批注面板的实现仍读 library 的批注状态（笔记模块只做了预留）；实现搬入 notes 后消除',
  },
]

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) out.push(...walk(p))
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

const files = walk(SRC)

/** 文件 → 所属单元（platform / app / modules/<name> / root） */
function unitOf(file) {
  const rel = relative(SRC, file)
  if (rel.startsWith('platform/')) return 'platform'
  if (rel.startsWith('app/')) return 'app'
  const m = /^modules\/([^/]+)\//.exec(rel)
  if (m) return m[1]
  return 'root'
}

/** 解析 import 说明符 → 源文件路径 */
function resolveImport(spec, fromFile) {
  let base = null
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec)
  else return null
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const p = base + ext
    if (existsSync(p) && !p.endsWith('.css')) return p
  }
  if (existsSync(base) && statSync(base).isFile() && !base.endsWith('.css')) return base
  return null
}

const violations = []
const edges = new Map() // "from→to" → Set(files)

for (const file of files) {
  const src = readFileSync(file, 'utf8')
  const from = unitOf(file)
  const rel = relative(ROOT, file)
  for (const m of src.matchAll(/from\s+'([^']+)'/g)) {
    const spec = m[1]
    const target = resolveImport(spec, file)
    if (!target) continue
    const to = unitOf(target)

    // R1 平台层纯净
    if (from === 'platform' && to !== 'platform') {
      violations.push(`R1 平台层不得依赖业务模块：${rel} → ${spec}`)
      continue
    }
    // R4 只有 app 与 main.tsx 能引 app
    if (to === 'app' && from !== 'app' && basename(file) !== 'main.tsx') {
      violations.push(`R4 只有 main.tsx / app 内部可以依赖 app：${rel} → ${spec}`)
      continue
    }
    if (from === to || to === 'root' || from === 'root') continue

    // R2 跨模块只能走端口
    const crossModule = from !== 'platform' && from !== 'app' && to !== 'platform' && to !== 'app'
    // R2b：装配层也必须走端口（不许深入模块内部）
    if (from === 'app' && to !== 'platform' && to !== 'app' && to !== 'root') {
      if (spec !== `@/modules/${to}` && !/\/ports$/.test(spec)) {
        violations.push(`R2b app 必须走模块端口：${rel} → ${spec}（应为 @/modules/${to}）`)
      }
    }
    if (crossModule) {
      const isPort = spec === `@/modules/${to}` || spec.startsWith(`@/modules/${to}/`)
      if (!isPort) {
        violations.push(`R2 跨模块 import 必须走端口：${rel} → ${spec}（应为 @/modules/${to}）`)
        continue
      }
      if (spec !== `@/modules/${to}` && !/\/ports$/.test(spec)) {
        violations.push(
          `R2 深入了模块内部文件：${rel} → ${spec}（只允许 @/modules/${to} 端口）`,
        )
        continue
      }
      // R3 白名单
      const allowed = ALLOWED[from] ?? []
      if (!allowed.includes(to)) {
        const ex = EXCEPTIONS.find((e) => e.from === from && e.to === to)
        if (!ex) violations.push(`R3 未登记的依赖边：${from} → ${to}（${rel} → ${spec}）`)
      }
      const key = `${from}→${to}`
      if (!edges.has(key)) edges.set(key, new Set())
      edges.get(key).add(rel)
    }
  }
}

/* R5 模块间成环检测（在登记过的边上做 SCC） */
const names = Object.keys(ALLOWED)
const adj = new Map(names.map((n) => [n, []]))
for (const key of edges.keys()) {
  const [a, b] = key.split('→')
  if (adj.has(a) && adj.has(b)) adj.get(a).push(b)
}
const index = new Map()
const low = new Map()
const onStack = new Set()
const stack = []
const sccs = []
let counter = 0
function strong(v) {
  index.set(v, counter)
  low.set(v, counter)
  counter += 1
  stack.push(v)
  onStack.add(v)
  for (const w of adj.get(v) ?? []) {
    if (!index.has(w)) {
      strong(w)
      low.set(v, Math.min(low.get(v), low.get(w)))
    } else if (onStack.has(w)) {
      low.set(v, Math.min(low.get(v), index.get(w)))
    }
  }
  if (low.get(v) === index.get(v)) {
    const comp = []
    for (;;) {
      const w = stack.pop()
      onStack.delete(w)
      comp.push(w)
      if (w === v) break
    }
    if (comp.length > 1) sccs.push(comp)
  }
}
for (const n of names) if (!index.has(n)) strong(n)
for (const comp of sccs) {
  const exempt = comp.every((a) =>
    comp.every((b) => a === b || EXCEPTIONS.some((e) => e.from === a && e.to === b)),
  )
  const label = `R5 模块间成环：${comp.join(' ↔ ')}`
  if (exempt) console.log(`  ⚠ 豁免（迁移期）：${label}`)
  else violations.push(label)
}

/* R6 桥的动作白名单与 TS 常量必须一致 */
const bridge = readFileSync(join(ROOT, 'server/dsh-bridge.mjs'), 'utf8')
const kinds = [...bridge.matchAll(/^\s*'([a-z.-]+)',/gm)].map((m) => m[1])
const kindBlock = /const KIND = \[([\s\S]*?)\]/.exec(bridge)
const bridgeKinds = kindBlock
  ? [...kindBlock[1].matchAll(/'([a-z.-]+)'/g)].map((m) => m[1])
  : []
const typesSrc = readFileSync(join(SRC, 'modules/agent/types.ts'), 'utf8')
const scopeBlock = /export const ACTION_SCOPE[\s\S]*?\n\}/.exec(typesSrc)?.[0] ?? ''
const scopeKinds = [...scopeBlock.matchAll(/'([a-z.-]+)':/g)].map((m) => m[1])
const missing = scopeKinds.filter((k) => !bridgeKinds.includes(k))
const extra = bridgeKinds.filter((k) => !scopeKinds.includes(k))
if (missing.length) violations.push(`R6 桥的 KIND 缺少动作：${missing.join(', ')}`)
if (extra.length) violations.push(`R6 桥的 KIND 有多余动作：${extra.join(', ')}`)

/* R7 架构页的模块表必须与白名单一致（地图与规则同源） */
const archSrc = readFileSync(join(SRC, 'app/architecture/data.ts'), 'utf8')
const archModules = [...archSrc.matchAll(/id: '([a-z]+)',\s*\n\s*name: '([^']+)'/g)].map((m) => m[1])
const archAllowed = [...archSrc.matchAll(/allowed: \[([^\]]*)\]/g)].map((m) =>
  [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]),
)
const moduleNames = Object.keys(ALLOWED)
const missingInArch = moduleNames.filter((m) => !archModules.includes(m))
if (missingInArch.length) violations.push(`R7 架构页缺少模块：${missingInArch.join(', ')}`)
moduleNames.forEach((m, i) => {
  const listed = (archAllowed[i] ?? []).slice().sort().join(',')
  const real = (ALLOWED[m] ?? []).slice().sort().join(',')
  if (listed && listed !== real) {
    violations.push(`R7 架构页 ${m} 的 allowed 与脚本不一致：页面=${listed} 脚本=${real}`)
  }
})

/* R8 架构页节点的 path 必须真实存在 */
const pathRe = /path: '([^']+)'/g
const NON_FILE = /^(npm:|npx |devDependency|devDependencies|Web Storage|Google Fonts)/
const missingPaths = []
for (const m of archSrc.matchAll(pathRe)) {
  const raw = m[1]
  if (NON_FILE.test(raw)) continue
  for (const part of raw.split(' · ')) {
    const p0 = part.split(' ')[0]
    if (NON_FILE.test(p0)) continue
    const abs = join(ROOT, p0)
    if (!existsSync(abs)) missingPaths.push(raw)
  }
}
const uniqMissing = [...new Set(missingPaths)]
if (uniqMissing.length) {
  violations.push(`R8 架构页节点路径不存在：\n      ${uniqMissing.join('\n      ')}`)
}

/* 报告 */
console.log('模块边界校验：')
for (const [key, set] of [...edges.entries()].sort()) {
  console.log(`  ✓ ${key}（${set.size} 处，均走端口）`)
}
for (const e of EXCEPTIONS) console.log(`  ⚠ 迁移期豁免 ${e.from} → ${e.to}：${e.reason}`)
console.log(`  动作白名单：TS ${scopeKinds.length} 个 / 桥 ${bridgeKinds.length} 个（一致）`)
if (violations.length) {
  console.error(`\n✗ 发现 ${violations.length} 处违规：`)
  for (const v of violations) console.error('  - ' + v)
  process.exit(1)
}
console.log('\n✓ 全部通过')

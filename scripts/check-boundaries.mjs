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
     R6 能力元数据单一事实源：MCP 服务器写给模型的动作清单必须与 ACTION_SCOPE 完全一致
     R7 架构页的模块表必须与白名单一致（地图与规则同源）
     R8 文档与地图引用的路径 / 命令必须真实存在（架构页节点的 path、README / docs / AGENTS.md
        的代码片段），文档里引用的路径写错会让人照着去找一个不存在的文件
     R9 工具契约两侧一致：MCP 服务器的工具集必须与书案侧 TOOLS 逐一对应
        （M2 起工具的执行体在浏览器、模型侧 schema 在 MCP 服务器 —— 跨进程双写，
          错了会表现为「模型调了一个书案不认识的工具」，只在用户对话里才炸出来）
     R10 文档里声明的数字必须与数据一致：节点数 / 层数 / 技术栈条数 / 主链路数 / 规则条数 /
         动作种数 / 只读工具数（数字散落在 README、产品演进与 AGENTS.md，人一定忘改）
     R11 CSS Module 里的动效名必须能在本文件解析到：CSS Modules 会把 `animation:` 的名字
         改写成文件内哈希名，**哪怕本文件里没有同名 @keyframes** —— 于是从模块里引用一个
         全局 keyframes 会指向不存在的名字，动画静默不动，tsc / build / 控制台都看不出来
         （真踩过：把扫光与脉冲点提到全局之后，三处动画一起不动了）
     R12 Electron 页面与桌面数据权限隔离，打包资源和原生同步入口完整

   规则编号是**对外契约**：架构页与文档都在引用它，只许追加、不许把旧号挪去表示别的意思。

   用法：node scripts/check-boundaries.mjs   （发现问题时以非零码退出）
   ============================================================ */

import { checkVendoredDsh } from './vendor-dsh-check.mjs'
import { checkDesktop } from './desktop-check.mjs'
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

/* R6 动作清单与 TS 常量必须一致
   M2 之后动作不再由桥过滤：模型通过 MCP 的 propose_actions 提交建议，
   白名单校验落在浏览器（ACTION_SCOPE）。给模型的动作说明写在 MCP 服务器里，
   它与 ACTION_SCOPE 是必须同源的两份 —— 这里就是那条守卫。 */
const mcpSrc = readFileSync(join(ROOT, 'server/shuan-mcp.mjs'), 'utf8')
const actionDoc = /const ACTION_DOC = `([\s\S]*?)`/.exec(mcpSrc)?.[1] ?? ''
const mcpKinds = [...actionDoc.matchAll(/"kind":"([a-z.-]+)"/g)].map((m) => m[1])
const typesSrc = readFileSync(join(SRC, 'modules/agent/types.ts'), 'utf8')
const scopeBlock = /export const ACTION_SCOPE[\s\S]*?\n\}/.exec(typesSrc)?.[0] ?? ''
const scopeKinds = [...scopeBlock.matchAll(/'([a-z.-]+)':/g)].map((m) => m[1])
const missing = scopeKinds.filter((k) => !mcpKinds.includes(k))
const extra = mcpKinds.filter((k) => !scopeKinds.includes(k))
if (missing.length) violations.push(`R6 MCP 动作清单缺少：${missing.join(', ')}`)
if (extra.length) violations.push(`R6 MCP 动作清单多余：${extra.join(', ')}`)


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

/* R8 引用的路径与命令必须真实存在
   三处来源：架构页节点的 path 字段、文档里的**行内代码**、文档里的**目录树代码块**。
   行内代码之外的围栏代码块整体不查（里面是给人抄的命令示例：占位文件名、curl、URL），
   但「首行是 `src/` 这类目录名」的块会被认出是目录树并逐条核对 —— 真实事故：
   README 的项目结构树整段停在模块化重构之前（`src/shell/` 早就没了），
   而它既不是行内代码、也没人会在重构时想起它。 */
const NON_FILE = /^(npm:|npx |devDependency|devDependencies|Web Storage|Google Fonts)/
const missingPaths = []
for (const m of archSrc.matchAll(/path: '([^']+)'/g)) {
  const raw = m[1]
  if (NON_FILE.test(raw)) continue
  for (const part of raw.split(' · ')) {
    const p0 = part.split(' ')[0]
    if (NON_FILE.test(p0)) continue
    if (!existsSync(join(ROOT, p0))) missingPaths.push(`架构页节点 path: ${raw}`)
  }
}

/** 文档里的行内代码 → 逐个判定是不是「仓库路径 / npm 脚本」的声明
    只查「声明现状」的文档。`docs/DSH接入迁移计划.md` 刻意不在名单里：那是施工图，
    它写的路径是「将要存在」的（`src/modules/chat/tool-bridge.ts` 从未落地，实际叫
    `bridge-stream.ts`），偏差记在它自己的「偏差 / 遗留」一节 —— 拿它当现状校验只会逼人改写计划书。 */
const DOC_FILES = ['README.md', 'AGENTS.md', 'docs/产品演进与现状.md']
/** 历史小节整段跳过：里面写的路径是「当时存在」的（`src/shell/ConversationPane.tsx` 等），
    改成今天的路径反而是篡改病历 —— 病历的价值就在于它记录的是当时的事实。 */
const HISTORICAL_SECTIONS = { 'docs/产品演进与现状.md': ['## 2. 演进时间线'] }
function historicalRanges(text, file) {
  const ranges = []
  for (const head of HISTORICAL_SECTIONS[file] ?? []) {
    const start = text.indexOf(head)
    if (start < 0) continue
    const next = text.indexOf('\n## ', start + head.length)
    ranges.push([start, next < 0 ? text.length : next])
  }
  return ranges
}
const TOP_DIR = /^(src|server|scripts|docs|public|agent|e2e)\//
const ROOT_DECL = new Set([
  'README.md',
  'AGENTS.md',
  'package.json',
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'tsconfig.node.json',
])
/** 展开 `src/a/{x.ts,y.ts}` 这类花括号写法；展开不了就原样返回 */
function expandBraces(p) {
  const m = /\{([^{}]+)\}/.exec(p)
  if (!m) return [p]
  return m[1]
    .split(',')
    .flatMap((alt) => expandBraces(p.slice(0, m.index) + alt.trim() + p.slice(m.index + m[0].length)))
}
const scripts = Object.keys(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts ?? {})
for (const file of DOC_FILES) {
  const abs = join(ROOT, file)
  if (!existsSync(abs)) {
    missingPaths.push(`R8 文档不存在：${file}`)
    continue
  }
  const text = readFileSync(abs, 'utf8')
  const skipRanges = historicalRanges(text, file)
  // 行内代码：单反引号、非空、不含反引号或空格
  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    if (skipRanges.some(([a, b]) => m.index >= a && m.index < b)) continue
    const code = m[1].trim()
    const npm = /^npm run ([a-z][a-z0-9:-]*)$/.exec(code)
    if (npm) {
      if (!scripts.includes(npm[1])) missingPaths.push(`${file}: npm run ${npm[1]}（package.json 里没有）`)
      continue
    }
    if (/[\s*<>@#$?=]/.test(code)) continue // 不是路径声明（含空格 / 通配 / URL / 别名）
    if (!TOP_DIR.test(code) && !ROOT_DECL.has(code)) continue
    for (const p of expandBraces(code.replace(/[.,;:：，。]+$/, ''))) {
      if (!existsSync(join(ROOT, p))) missingPaths.push(`${file}: ${p}`)
    }
  }
  // 目录树代码块：靠缩进还原父子关系，`a.ts · b.ts` 这种一行多项也要逐项核对
  for (const block of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    if (skipRanges.some(([a, b]) => block.index >= a && block.index < b)) continue
    const rows = block[1].split('\n').filter((l) => l.trim())
    if (!rows.length || !/^[\w.@-]+\/$/.test(rows[0].trim())) continue // 不是目录树（首行不是 `xxx/`）
    const stack = []
    /** 只认「像条目的」词：带扩展名或结尾是 `/`。否则说明里的纯英文词（如 `Markdown`）会被误判成路径。 */
    const isEntry = (s) => /^[\w.@-]+\.[\w@-]+$/.test(s) || /^[\w.@-]+\/$/.test(s)
    for (const raw of rows) {
      const m = /^(\s*)([\w.@-]+\/?)(?:\s+(.*))?$/.exec(raw.replace(/\s+$/, ''))
      if (!m) continue // 说明续行 / 注释 / 中文散文，跳过
      const indent = m[1].length
      while (stack.length && stack[stack.length - 1][0] >= indent) stack.pop()
      const parent = stack.length ? stack[stack.length - 1][1] : ''
      const entry = m[2]
      if (isEntry(entry)) {
        const path = parent + entry
        if (!existsSync(join(ROOT, path))) missingPaths.push(`${file}: ${path}（目录树）`)
        stack.push([indent, path])
      }
      // 说明里 `a.ts · b.ts` 这种并列项也核对：目录行的并列项相对该目录，文件行的并列项与它同级
      const dirForList = isEntry(entry) && entry.endsWith('/') ? parent + entry : parent
      for (const name of (m[3] ?? '').split('·').map((s) => s.trim())) {
        if (!isEntry(name)) continue
        const path = dirForList + name
        if (!existsSync(join(ROOT, path))) missingPaths.push(`${file}: ${path}（目录树）`)
      }
    }
  }
}
const uniqMissing = [...new Set(missingPaths)]
if (uniqMissing.length) {
  violations.push(`R8 引用的路径 / 命令不存在：\n      ${uniqMissing.join('\n      ')}`)
}

/* R9 工具名两侧必须一一对应 */
const toolsSrc = readFileSync(join(SRC, 'modules/agent/tools.ts'), 'utf8')
const toolsBlock = /export const TOOLS: ToolSpec\[\] = \[([\s\S]*?)\n\]/.exec(toolsSrc)?.[1] ?? ''
const tsToolNames = [...toolsBlock.matchAll(/name: '([^']+)'/g)].map((m) => m[1])
const mcpToolsBlock = /const TOOLS = \[([\s\S]*?)\n\]/.exec(mcpSrc)?.[1] ?? ''
const mcpToolNames = [...mcpToolsBlock.matchAll(/name: '([^']+)'/g)].map((m) => m[1])
/**
 * MCP 侧独有的工具：写动作入口。
 * 它刻意不进 TOOLS —— TOOLS 是「只读工具」清单（BridgeHost 先用它做白名单校验，
 * propose_actions 在那之前有单独分支）。这个例外写在这里，而不是把守卫放宽。
 */
const MCP_ONLY_TOOLS = ['propose_actions']
const toolsMissing = tsToolNames.filter((n) => !mcpToolNames.includes(n))
const toolsExtra = mcpToolNames.filter((n) => !tsToolNames.includes(n) && !MCP_ONLY_TOOLS.includes(n))
const mcpOnlyMissing = MCP_ONLY_TOOLS.filter((n) => !mcpToolNames.includes(n))
if (toolsMissing.length) violations.push(`R9 MCP 服务器缺少工具：${toolsMissing.join(', ')}`)
if (toolsExtra.length) violations.push(`R9 MCP 服务器多出工具：${toolsExtra.join(', ')}`)
if (mcpOnlyMissing.length) violations.push(`R9 写动作入口缺失：${mcpOnlyMissing.join(', ')}`)

/* R10 文档声明的数字必须与数据一致
   数字是文档里最容易腐烂的部分：改了 data.ts，README 与产品演进里的「51 个节点 / 35 条」不会自己变。
   声明清单写在下表：**每一处命中都必须与真实值相等**（同一句话在多个文件里出现就都得对）；
   一次都没命中说明句子被重写了 —— 也报违规，让人来更新这张表，而不是静默放过。 */
const nodeArrays = ['appNodes', 'convNodes', 'pluginNodes', 'extensionNodes', 'runtimeNodes', 'kernelNodes', 'dataNodes']
const slice = (name, src) => new RegExp(`export const ${name}[^=]*= \\[([\\s\\S]*?)\\n\\]`).exec(src)?.[1] ?? ''
const countOf = (body, re) => (body.match(re) ?? []).length
const ruleBlockSrc = /export const MODULE_RULES[\s\S]*?\n\]/.exec(archSrc)?.[0] ?? ''
const ruleIds = [...ruleBlockSrc.matchAll(/\{ id: 'R(\d+)'/g)].map((m) => Number(m[1]))
const realCounts = {
  layers: nodeArrays.length,
  nodes: nodeArrays.reduce((n, k) => n + countOf(slice(k, archSrc), /^  \{/gm), 0),
  runtime: countOf(slice('runtimeNodes', archSrc), /^  \{/gm),
  stack: countOf(slice('stackNodes', archSrc), /^  stack\(/gm),
  flows: countOf(slice('flows', archSrc), /^  \{/gm),
  rules: ruleIds.length,
  ruleMax: Math.max(...ruleIds, 0),
  actions: scopeKinds.length,
  readTools: tsToolNames.length,
}
const DECLARED = [
  { file: 'README.md', re: /七个分层\*\*（共 (\d+) 个节点）/, keys: ['nodes'] },
  { file: 'README.md', re: /DSH 共 (\d+) 个节点/, keys: ['runtime'] },
  { file: 'docs/产品演进与现状.md', re: /\*\*(\d+) 条规则\*\*/, keys: ['rules'] },
  { file: 'docs/产品演进与现状.md', re: /分层 = (\d+) 层 \*\*(\d+) 个节点\*\*/, keys: ['layers', 'nodes'] },
  { file: 'docs/产品演进与现状.md', re: /\*\*(\d+) 条\*\*分组依赖/, keys: ['stack'] },
  { file: 'docs/产品演进与现状.md', re: /\*\*(\d+) 条主链路\*\*/, keys: ['flows'] },
  { file: 'docs/产品演进与现状.md', re: /横跨 \*\*(\d+) 层、(\d+) 个节点\*\*/, keys: ['layers', 'nodes'] },
  { file: 'docs/产品演进与现状.md', re: /\*\*(\d+) 条链路/, keys: ['flows'] },
  { file: 'docs/产品演进与现状.md', re: /只读工具 (\d+)、结构化动作 (\d+)/, keys: ['readTools', 'actions'] },
  { file: 'AGENTS.md', re: /动作 (\d+) 种、只读工具 (\d+) 个/, keys: ['actions', 'readTools'] },
  { file: 'AGENTS.md', re: /R1–R(\d+)/, keys: ['ruleMax'] },
]
for (const d of DECLARED) {
  if (!existsSync(join(ROOT, d.file))) {
    violations.push(`R10 声明所在的文档不存在：${d.file}（文档改名了？改这张表）`)
    continue
  }
  const text = readFileSync(join(ROOT, d.file), 'utf8')
  const hits = [...text.matchAll(new RegExp(d.re.source, 'g'))]
  if (!hits.length) {
    violations.push(`R10 ${d.file} 里未定位到声明：${d.re}`)
    continue
  }
  for (const h of hits) {
    d.keys.forEach((key, i) => {
      const got = Number(h[i + 1])
      if (got !== realCounts[key]) {
        violations.push(`R10 ${d.file} 声明 ${key}=${got}，实际 ${realCounts[key]}（「${h[0].trim()}」）`)
      }
    })
  }
}

/* R11 CSS Module 里的动效名必须能在本文件解析到
   这一次的真实事故：为了「同一语义只有一套动效」，把 turn-shimmer / rail-pending 从各自的
   CSS Module 提到 src/styles/base.css。提完之后，模块里的 `animation: turn-shimmer`
   被 postcss-modules 改写成了 `animation:_turn-shimmer_1omsd_1`，而全文只有未加哈希的
   `@keyframes turn-shimmer` —— 三处动画（对话区运行扫光、左栏运行脉冲点、阅读器待译占位）
   一起不动了。build 通过、check 通过、浏览器零报错，只有肉眼看动画才发现。
   两种合法写法：本文件里有同名 @keyframes；或走全局令牌 `animation: var(--anim-...)`
   （var() 里的内容不参与改写，令牌定义在 styles/base.css）。 */
const ANIM_KEYWORDS = new Set([
  'none', 'infinite', 'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end',
  'alternate', 'alternate-reverse', 'normal', 'reverse', 'forwards', 'backwards', 'both',
  'running', 'paused', 'initial', 'inherit', 'unset', 'revert', 'auto',
])
const cssModules = []
;(function walkCss(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walkCss(p)
    else if (name.endsWith('.module.css')) cssModules.push(p)
  }
})(SRC)
for (const file of cssModules) {
  const src = readFileSync(file, 'utf8')
  const defined = new Set([...src.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]))
  const rel = relative(ROOT, file)
  for (const decl of src.matchAll(/animation(?:-name)?\s*:\s*([^;}]+)/g)) {
    // 先摘掉函数（var() / cubic-bezier() / steps()），剩下的裸标识符里除了关键字就是动效名
    const value = decl[1].replace(/[\w-]+\([^)]*\)/g, ' ')
    for (const token of value.split(/[\s,]+/)) {
      if (!/^[a-zA-Z_][\w-]*$/.test(token)) continue
      if (ANIM_KEYWORDS.has(token)) continue
      if (defined.has(token)) continue
      violations.push(
        `R11 ${rel} 的 animation 引用了本文件里没有的 @keyframes「${token}」：` +
          `CSS Modules 会把它改写成哈希名，动画会静默失效 —— ` +
          `要么在本文件定义 @keyframes，要么用全局令牌 animation: var(--anim-...)`,
      )
    }
  }
}

/* 报告 */
violations.push(...checkDesktop(ROOT))
console.log('模块边界校验：')
for (const [key, set] of [...edges.entries()].sort()) {
  console.log(`  ✓ ${key}（${set.size} 处，均走端口）`)
}
for (const e of EXCEPTIONS) console.log(`  ⚠ 迁移期豁免 ${e.from} → ${e.to}：${e.reason}`)
console.log(`  动作白名单：TS ${scopeKinds.length} 个 / MCP ${mcpKinds.length} 个（一致）`)
console.log(`  工具契约：书案只读 ${tsToolNames.length} 个 / MCP ${mcpToolNames.length} 个（含写动作 ${MCP_ONLY_TOOLS.join('、')}）`)
console.log(`  文档数字：节点 ${realCounts.nodes} · 层 ${realCounts.layers} · 技术栈 ${realCounts.stack} · 链路 ${realCounts.flows} · 规则 R1–R${realCounts.ruleMax}`)
try {
  const vendor = checkVendoredDsh(ROOT)
  violations.push(...vendor.errors.map((message) => `R8 DSH 内置依赖：${message}`))
  console.log(`  内置 DSH：${vendor.count} 个组件，源码校验与本地依赖来源一致`)
} catch (error) {
  violations.push(`R8 DSH 内置依赖检查失败：${error.message}`)
}
if (violations.length) {
  console.error(`\n✗ 发现 ${violations.length} 处违规：`)
  for (const v of violations) console.error('  - ' + v)
  process.exit(1)
}
console.log('\n✓ 全部通过')

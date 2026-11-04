/* 阅读器双语翻译验收：筛除口径、Google 响应解析、翻译单位的键、队列的并发 / 退避 / 熔断。

   为什么需要它：这几条都是「错了也不会报错，只会静默错下去」的地方——
     · 筛除写松了，整本中文书都会被送去翻译（每次打开书都在烧请求）；
     · 解析写松了，形状一变就把 undefined 当译文渲染成空白；
     · 键两侧不一致，译文会挂到别的段落下面；
     · 退避 / 熔断写错，端点挂掉时阅读器会对着一个连不上的地址死磕。
   浏览器里的断言（译文位置、位置稳定、缓存命中）在 nav-verify 的 verifyBilingual 里。

   用法：npm run verify:translate        （纯函数 + 假 fetch，不需要起任何服务，不连 Google）
*/
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODULE = 'src/modules/reading/translate/engine.ts'

/** 与 event-map-verify / epub-verify 同一套做法：esbuild 转成 ESM 后 import，测的是真代码而不是副本 */
async function loadEngine() {
  const out = await build({
    entryPoints: [join(root, MODULE)],
    bundle: false,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  })
  const dir = mkdtempSync(join(tmpdir(), 'shuan-translate-'))
  const file = join(dir, 'engine.mjs')
  writeFileSync(file, out.outputFiles[0].text)
  const mod = await import(pathToFileURL(file).href)
  return { api: mod, dispose: () => execFileSync('trash', [dir]) }
}

const problems = []
const ok = (label, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`)
  if (!cond) problems.push(label)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** 响应形状照抄真实返回：[[["译文","原文",…],…], null, "en", …] */
const googleBody = (text, source = 'en') => [[[text, 'source', null, null, 3]], null, source]

const { api, dispose } = await loadEngine()
const {
  blockUnits,
  createTranslateEngine,
  inlineKey,
  isChineseLang,
  parseTranslateResponse,
  shouldTranslate,
  unitKeys,
} = api

console.log(`双语翻译验收（${MODULE}）\n`)

/* ---------- 1. 送翻前的筛除 ---------- */
console.log('筛除（shouldTranslate）')
const FILTER_CASES = [
  ['英文段落', 'A translation memory is useful when reading a second language.', true],
  ['英文短标题', 'Introduction', true],
  ['中文段落', '阅读工具经历了三代演进：从静态的电子书阅读器，到带高亮与笔记的稍后读应用。', false],
  ['中英混排但以中文为主', '这是一段中文，里面夹了一个 API 的名字。', false],
  ['纯数字与符号', '2609.10001 — [1] · 42%', false],
  ['单个字母', 'A', false],
  ['符号串', '———', false],
  ['空串', '   ', false],
  ['中文标题', '第 1 章 引言', false],
  // 入参防护：畸形 EPUB 里可以有一段十兆的 ASCII，绝不能整段发出去
  ['超长段落（>8000 字）', 'A very long English paragraph. '.repeat(400), false],
  ['刚好 8000 字以内', 'A short English sentence. '.repeat(100), true],
]
for (const [label, text, want] of FILTER_CASES) {
  ok(label, shouldTranslate(text) === want, `得到 ${shouldTranslate(text)}，期望 ${want}`)
}
ok('语种判中文', isChineseLang('zh-CN') && isChineseLang('ZH') && !isChineseLang('en'))

/* ---------- 2. 响应解析 ---------- */
console.log('\n解析（parseTranslateResponse）')
const parsed = parseTranslateResponse(googleBody('敏捷的棕色狐狸。'))
ok('正常响应取到译文', parsed?.text === '敏捷的棕色狐狸。' && parsed.skip === false, JSON.stringify(parsed))
const joined = parseTranslateResponse([[[ '第一句。', 'a' ], [ '第二句。', 'b' ]], null, 'en'])
ok('多句拼接', joined?.text === '第一句。第二句。', String(joined?.text))
const chinese = parseTranslateResponse(googleBody('这段本来就是中文。', 'zh-CN'))
ok('源语言是中文 → skip', chinese?.skip === true && chinese.text === '', JSON.stringify(chinese))
ok('形状不符 → null', parseTranslateResponse({ nope: 1 }) === null && parseTranslateResponse([[null], null, 'en']) === null)
ok('空译文 → null', parseTranslateResponse([[[ '', 'a' ]], null, 'en']) === null)

/* ---------- 3. 翻译单位的键：渲染侧与引擎侧必须同口径 ---------- */
console.log('\n翻译单位（blockUnits / unitKeys）')
const para = { id: 'p-1', type: 'paragraph', text: 'Hello world' }
const list = { id: 'p-2', type: 'list', items: ['first item', 'second item'] }
const figure = { id: 'p-3', type: 'figure', caption: 'A figure caption' }
const heading = { id: 'p-4', type: 'heading', level: 1, text: 'Introduction' }
ok('段落一条、键就是块 id', blockUnits(para).length === 1 && blockUnits(para)[0].key === 'p-1')
ok('列表每项一条', blockUnits(list).map((u) => u.key).join(',') === 'p-2#0,p-2#1', blockUnits(list).map((u) => u.key).join(','))
ok('图注一条', blockUnits(figure)[0].key === inlineKey('p-3', 0))
ok('unitKeys 与 blockUnits 同序', unitKeys(list).join(',') === blockUnits(list).map((u) => u.key).join(','))
ok('标题一条', unitKeys(heading).join(',') === 'p-4')
// 畸形 EPUB 可以把十万个 <li> 塞进一个块：单块条数必须封顶，否则就是十万次 IDB 读 + 十万次请求
const hugeList = { id: 'p-5', type: 'list', items: Array.from({ length: 500 }, (_, i) => `item number ${i}`) }
ok('单块的列表条数封顶 200', blockUnits(hugeList).length === 200 && unitKeys(hugeList).length === 200, `得到 ${blockUnits(hugeList).length}`)

/* ---------- 4. 队列：并发 / 去重 / 退避 / 熔断 ---------- */
console.log('\n队列（createTranslateEngine）')

/** 假 fetch：按调用顺序返回预设结果，并记录同时在飞的峰值 */
function fakeFetch(plans) {
  const state = { inflight: 0, peak: 0, calls: [] }
  const impl = async (_url, init) => {
    const q = new URLSearchParams(init.body).get('q')
    state.calls.push(q)
    state.inflight += 1
    state.peak = Math.max(state.peak, state.inflight)
    const plan = plans[Math.min(state.calls.length - 1, plans.length - 1)]
    try {
      if (typeof plan === 'function') return await plan(q)
      if (plan instanceof Error) throw plan
      return plan
    } finally {
      state.inflight -= 1
    }
  }
  return { impl, state }
}
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

// 4a. 正常路径 + 去重 + 并发上限
{
  const { impl, state } = fakeFetch([async (q) => { await sleep(30); return response(googleBody(`译：${q}`)) }])
  const results = new Map()
  const failures = []
  const engine = createTranslateEngine({
    fetchImpl: impl,
    onResult: (unit, result) => results.set(unit.key, result.text),
    onFailure: (unit) => failures.push(unit.key),
    onState: () => {},
  })
  const units = Array.from({ length: 6 }, (_, i) => ({ key: `u-${i}`, text: `sentence number ${i}` }))
  engine.enqueue(units)
  engine.enqueue(units) // 重复入队必须被吃掉
  await sleep(220)
  ok('全部拿到译文', results.size === 6, `得到 ${results.size}`)
  ok('重复入队不重复请求', state.calls.length === 6, `请求 ${state.calls.length} 次`)
  ok('并发不超过 3', state.peak <= 3, `峰值 ${state.peak}`)
  ok('拿到的是自己的译文', results.get('u-3') === '译：sentence number 3', String(results.get('u-3')))
  ok('跑完回到 idle', engine.getState() === 'idle', engine.getState())
  engine.dispose()
}

// 4b. 429 退避后成功（用真实计时器，等一个退避档）
{
  let attempt = 0
  const { impl } = fakeFetch([
    () => response({}, 429),
    async (q) => { attempt += 1; return response(googleBody(`退避后：${q}`)) },
  ])
  const results = new Map()
  const engine = createTranslateEngine({ fetchImpl: impl, onResult: (u, r) => results.set(u.key, r.text), onFailure: () => {}, onState: () => {} })
  const startedAt = Date.now()
  engine.enqueue([{ key: 'r-1', text: 'retry me' }])
  await sleep(60)
  ok('429 后先退避，不当场重试', results.size === 0 && attempt === 0, `已尝试 ${attempt} 次`)
  await sleep(1400)
  ok('退避后重试成功', results.get('r-1') === '退避后：retry me', String(results.get('r-1')))
  ok('退避时长不小于一个档位', Date.now() - startedAt >= 900, `${Date.now() - startedAt}ms`)
  engine.dispose()
}

// 4c. 端点不可达 → 立即熔断；retry() 能把队列捡回来
{
  let broken = true
  const { impl } = fakeFetch([async (q) => {
    if (broken) throw new TypeError('Failed to fetch')
    return response(googleBody(`恢复：${q}`))
  }])
  const states = []
  const results = new Map()
  const engine = createTranslateEngine({
    fetchImpl: impl,
    onResult: (u, r) => results.set(u.key, r.text),
    onFailure: () => {},
    onState: (s) => states.push(s),
  })
  engine.enqueue([{ key: 'd-1', text: 'offline one' }, { key: 'd-2', text: 'offline two' }])
  await sleep(80)
  ok('连不上就熔断，不继续打', engine.getState() === 'unavailable' && states.includes('unavailable'), states.join(','))
  broken = false
  engine.retry()
  await sleep(120)
  ok('重试后恢复', engine.getState() === 'idle' && results.size === 2, `state=${engine.getState()} 结果=${results.size}`)
  engine.dispose()
}

// 4d. 一次终态失败（400）不该拖垮整队
{
  const { impl } = fakeFetch([
    () => response({}, 400),
    async (q) => response(googleBody(`继续：${q}`)),
  ])
  const results = new Map()
  const failures = []
  const engine = createTranslateEngine({
    fetchImpl: impl,
    onResult: (u, r) => results.set(u.key, r.text),
    onFailure: (u) => failures.push(u.key),
    onState: () => {},
  })
  engine.enqueue([{ key: 'f-1', text: 'bad request' }, { key: 'f-2', text: 'good request' }])
  await sleep(120)
  ok('坏的那条跳过，好的继续', results.size === 1 && results.get('f-2') === '继续：good request', [...results.entries()].map(([k, v]) => `${k}=${v}`).join(','))
  // 终态失败必须回调：否则调用方那条「待译占位」永远撤不掉，扫光会一直转
  ok('终态失败会通知调用方', failures.join(',') === 'f-1', failures.join(','))
  engine.dispose()
}

// 4e. 成本闸门：单次打开一本书的送翻条数封顶（畸形文档不该把用户的 IP 打进限流名单）
{
  const { impl, state } = fakeFetch([async (q) => response(googleBody(`译：${q}`))])
  const engine = createTranslateEngine({ fetchImpl: impl, onResult: () => {}, onFailure: () => {}, onState: () => {} })
  engine.enqueue(Array.from({ length: 4100 }, (_, i) => ({ key: `c-${i}`, text: `paragraph number ${i}` })))
  await sleep(400)
  ok('单本书送翻条数封顶 4000', state.calls.length === 4000, `实际请求 ${state.calls.length} 次`)
  engine.dispose()
}

dispose()
console.log(problems.length === 0 ? '\n全部通过：筛除 / 解析 / 键 / 队列' : `\n有 ${problems.length} 项不通过`)
if (problems.length) process.exitCode = 1

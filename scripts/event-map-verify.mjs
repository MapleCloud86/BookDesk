/* 事件映射验收：DSH 注入的上下文不得进入书案事件流。

   为什么需要它：DSH 把「工作区指令」（AGENTS.md，source.kind='agent-instructions'）与
   「运行时上下文」（source.kind='plugin'）也写成 user/message 事件，与真实用户消息**同类型**。
   书案的映射一度只按事件类型匹配，于是整篇 AGENTS.md 被当成用户发言渲染 —— 同一个根因还会
   污染轨迹（多两条「用户消息」）、会话标题（取首条 user.message）与 session.recent
   （把开发规范当「用户：」喂回模型）。tsc / 边界检查 / 构建都抓不到这一类。

   判据只认 source.kind === 'user'，与 DSH 自己的口径一致
   （dsh-session 里 `source.kind === 'user' ? 'steering' : 'context'`）。

   两段断言：① mapDshEvent 只让 source.kind === 'user' 进流；② 清理旧库用的内容判据
   （isInjectedContextText）认得注入文本、不误伤真实提问。

   用法：npm run verify:events        （纯函数，不需要起任何服务）
*/
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODULE = 'src/modules/chat/session/dsh-events.ts'

/** 与 epub-verify 同一套做法：esbuild 转成 ESM 后 import，测的是真代码而不是副本 */
async function loadMapper() {
  const out = await build({
    entryPoints: [join(root, MODULE)],
    bundle: false,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  })
  const dir = mkdtempSync(join(tmpdir(), 'shuan-event-map-'))
  const file = join(dir, 'dsh-events.mjs')
  writeFileSync(file, out.outputFiles[0].text)
  const mod = await import(pathToFileURL(file).href)
  return { api: mod, dispose: () => execFileSync('trash', [dir]) }
}

/* 事件形状照抄真实会话（s-1789369704053-wkuyq）里落库的样子，只截断长文本 */
const blocks = (t) => [{ type: 'text', text: t }]
const CASES = [
  {
    label: '用户消息',
    want: 'user.message',
    ev: {
      type: 'user/message',
      seq: 7,
      data: { content: blocks('给我推荐一本书，只推荐一本'), source: { kind: 'user' } },
    },
  },
  {
    label: '工作区指令（AGENTS.md）',
    want: null,
    ev: {
      type: 'user/message',
      seq: 8,
      data: {
        content: blocks('<system-reminder>\nThe following workspace instructions may be relevant…'),
        source: { kind: 'agent-instructions', form: 'instructions', path: 'AGENTS.md' },
      },
    },
  },
  {
    label: '运行时上下文（dsh-system-prompt）',
    want: null,
    ev: {
      type: 'user/message',
      seq: 9,
      data: {
        content: blocks('Current runtime context. This snapshot supersedes earlier ones…'),
        source: { kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt', form: 'snapshot' },
      },
    },
  },
  {
    label: '请求头（含系统提示词与工具 schema）',
    want: null,
    ev: { type: 'request/header', seq: 11, data: { header: { system: '你是「书案」阅读工作台的读书管家…' } } },
  },
  {
    label: '流式分片',
    want: null,
    ev: { type: 'assistant/chunk', seq: 12, data: { delta: '推荐' } },
  },
]

const { api, dispose } = await loadMapper()
const { mapDshEvent, isInjectedContextText } = api
const problems = []
const ok = (label, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`)
  if (!cond) problems.push(label)
}

console.log(`事件映射验收（${MODULE}）\n`)
for (const c of CASES) {
  const mapped = mapDshEvent(c.ev)
  const got = mapped ? mapped.type : null
  ok(`${c.ev.type} → ${c.label}`, got === c.want, `得到 ${got ?? 'null（丢弃）'}，期望 ${c.want ?? 'null（丢弃）'}`)
}

/* 过滤不能误伤内容：真实用户消息的正文必须逐字保留 */
const real = CASES[0]
const kept = mapDshEvent(real.ev)
ok('用户消息正文未被改动', kept?.payload?.text === '给我推荐一本书，只推荐一本', String(kept?.payload?.text ?? ''))

/* 旧库清理用的内容判据：当年落库的注入事件没留 source.kind，只能按内容认，别误伤真实提问 */
console.log('\n旧库清理判据（isInjectedContextText）')
const TEXT_CASES = [
  { label: 'AGENTS.md 注入块', text: '<system-reminder>\nThe following workspace instructions…', want: true },
  { label: '运行时上下文快照', text: 'Current runtime context. This snapshot supersedes…', want: true },
  { label: '标题被 18 字截断', text: 'Current runtime co', want: true },
  { label: '真实提问', text: '给我推荐一本书，只推荐一本', want: false },
  { label: '普通短标题不误伤', text: 'Current', want: false },
  { label: '空文本', text: '', want: false },
]
for (const c of TEXT_CASES) {
  const got = isInjectedContextText(c.text)
  ok(`判据 · ${c.label}`, got === c.want, `得到 ${got}，期望 ${c.want}`)
}

dispose()

if (problems.length) {
  console.log(`\n✗ 事件映射验收不通过（${problems.length} 项）：${problems.join('、')}`)
  console.log('  DSH 把注入的上下文写成 user/message 事件，只按事件类型匹配就会把它当成用户发言。')
  process.exit(1)
}
console.log('\n✓ 判定正确：只有 source.kind === \'user\' 进入书案事件流')

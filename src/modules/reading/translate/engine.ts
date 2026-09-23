/* ============================================================
   阅读器双语翻译 · 引擎（纯 TS：不认识 React，也不认识 DOM）

   为什么单独一层：译文来自 Google 的非官方 Web 端点
   （`translate_a/single?client=gtx`）—— 免费、无 Key、带 CORS，
   但随时可能改形状或限流。把「送什么、怎么退避、失败算什么」
   收在这里，端点失效时只换 provider，不动阅读器。

   可见性与缓存的判定都不在这里：调用方按「原文内容」决定要不要送翻、
   并读写通用 KV。本文件只负责「把一条文本换成中文，或者诚实地失败」。
   ============================================================ */
import type { Block } from '@/platform/contracts'

/** 翻译单位：正文块一条，列表项与图注各算一条 */
export interface TranslateUnit {
  /** 结果索引键，与渲染侧共用（见 unitKeys） */
  key: string
  text: string
}

export interface TranslateResult {
  /** 中文译文；skip 为真时为空串 */
  text: string
  /** 源语言本来就是中文：不必翻，也不要再重试 */
  skip: boolean
}

export const DEFAULT_TARGET = 'zh-CN'

/** 非官方 Web 端点：与 translate.google.com 网页版同源，免 Key、回 CORS */
const ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
/** 并发上限：网页版也是一段一段送，3 条足够快又不容易撞限流 */
const CONCURRENCY = 3
/** 可重试失败（429 / 5xx）的退避序列；用尽即算这一条终态失败 */
const BACKOFF_MS = [900, 2400, 6000]
/** 连续终态失败到这个数就熔断：与其让占位扫光一直转，不如明确说「不可用」 */
const BREAKER_LIMIT = 5

/**
 * 送翻的长度上下限。上限不是翻译质量考虑，是**入参防护**：
 * 段落文本来自用户导入的 EPUB / PDF，可能是一段十兆的 ASCII（导入器只对图片设了字节预算）。
 * 超长的整段直接不翻 —— 宁可这一段没有译文，也不把十兆发出去、或者在主线程上拼两遍。
 */
const MAX_TEXT_CHARS = 8000
/**
 * 单个块最多送翻多少条：`list` 是一块多条的，一个畸形 EPUB 可以塞十万个 `<li>`，
 * 不设上限就会变成十万次 IndexedDB 读 + 十万次网络请求（并发 3，够打到被限流）。
 */
const MAX_UNITS_PER_BLOCK = 200
/**
 * 单次打开一本书最多送翻多少条（超出不再入队）。一本书正常也就几千段，
 * 这是给畸形文档兜底的**成本闸门**：少翻一些，也不把用户的 IP 送进限流名单。
 */
const MAX_UNITS_PER_DOCUMENT = 4000

export type EngineState = 'idle' | 'running' | 'unavailable'

/* ---------------- 纯函数：筛除 / 解析（可单测） ---------------- */

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g

/**
 * 送翻前的本地筛除。宁可少送，也别为一段已经读得懂的中文再打一次网络：
 * 中文占比高、没有拉丁字母（数字 / 公式 / 分隔符）、短到不可能成句，都不翻。
 */
export function shouldTranslate(text: string): boolean {
  const t = text.trim()
  if (t.length < 2 || t.length > MAX_TEXT_CHARS) return false
  const letters = t.match(/[A-Za-z]/g)?.length ?? 0
  if (letters < 2) return false
  const cjk = t.match(CJK)?.length ?? 0
  const visible = t.replace(/\s/g, '').length || 1
  return cjk / visible < 0.2
}

export function isChineseLang(lang: string): boolean {
  return /^zh/i.test(lang.trim())
}

/**
 * Google 的形状：`[[["译文","原文",…],…], null, "en", …]`
 * `payload[0]` 是按句切分的数组，`payload[2]` 是探测到的源语言。
 * 形状不符一律返回 null（当作这一条失败），不要猜。
 */
export function parseTranslateResponse(payload: unknown): TranslateResult | null {
  if (!Array.isArray(payload)) return null
  const segments = payload[0]
  if (!Array.isArray(segments)) return null
  const lang = typeof payload[2] === 'string' ? payload[2] : ''
  const text = segments
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('')
    .trim()
  if (isChineseLang(lang)) return { text: '', skip: true }
  if (!text) return null
  return { text, skip: false }
}

/* ---------------- 翻译单位：渲染侧与引擎侧共用同一套键 ---------------- */

/** 列表项 / 图注这种「一个块里多条文本」的键 */
export function inlineKey(blockId: string, index: number): string {
  return `${blockId}#${index}`
}

/**
 * 该块要送翻的文本。列表按 MAX_UNITS_PER_BLOCK 截断：渲染侧（BlockView 的 memo 比较器）
 * 与这里必须同一套键与同一个上限，否则「有没有译文」两边会对不上。
 */
export function blockUnits(block: Block): TranslateUnit[] {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
    case 'quote':
      return [{ key: block.id, text: block.text }]
    case 'list':
      return block.items
        .slice(0, MAX_UNITS_PER_BLOCK)
        .map((text, i) => ({ key: inlineKey(block.id, i), text }))
    case 'figure':
      return [{ key: inlineKey(block.id, 0), text: block.caption }]
    default:
      return []
  }
}

/** 该块涉及的全部结果键：BlockView 的 memo 比较器用它判断「这块的译文变了吗」 */
export function unitKeys(block: Block): string[] {
  return blockUnits(block).map((u) => u.key)
}

/* ---------------- 队列 / 并发 / 退避 ---------------- */

interface QueueItem {
  unit: TranslateUnit
  attempt: number
  /** 早于此刻不发送（退避用）；0 表示立即可发 */
  notBefore: number
}

export interface TranslateEngineOptions {
  lang?: string
  /** 验收脚本注入桩用；默认全局 fetch */
  fetchImpl?: typeof fetch
  /** unit 一并回传：调用方要拿原文当缓存键的校验值（src） */
  onResult: (unit: TranslateUnit, result: TranslateResult) => void
  /** 这一条不会再有结果了（终态失败）：调用方要把待译占位撤掉，否则扫光会一直转 */
  onFailure: (unit: TranslateUnit) => void
  onState: (state: EngineState) => void
}

export interface TranslateEngine {
  /** 入队（已在队 / 已完成的键自动忽略）；调用方已按「离视口近」排好序 */
  enqueue: (units: TranslateUnit[]) => void
  /** 熔断后手工重试：重置熔断、把终态失败的重新入队、继续跑剩下的 */
  retry: () => void
  getState: () => EngineState
  dispose: () => void
}

export function createTranslateEngine({
  lang = DEFAULT_TARGET,
  fetchImpl,
  onResult,
  onFailure,
  onState,
}: TranslateEngineOptions): TranslateEngine {
  const doFetch = fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const queue: QueueItem[] = []
  /** 本次会话认领过的键：避免同一段被反复排队 */
  const known = new Set<string>()
  /** 终态失败（4xx / 重试用尽 / 形状不符），等 retry() 捞回来 */
  const failed = new Map<string, TranslateUnit>()
  const controllers = new Set<AbortController>()
  let inflight = 0
  let state: EngineState = 'idle'
  let badStreak = 0
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function setState(next: EngineState) {
    if (state === next) return
    state = next
    onState(next)
  }

  function scheduleWake() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (disposed || state === 'unavailable' || queue.length === 0) return
    const now = Date.now()
    // 只有「在等退避」时才需要闹钟；正常情况由 run() 结束时自己 pump
    const waiting = queue.filter((item) => item.notBefore > now)
    if (waiting.length === 0) return
    const delay = Math.max(60, Math.min(...waiting.map((i) => i.notBefore)) - now)
    timer = setTimeout(() => {
      timer = null
      pump()
    }, delay)
  }

  function pump() {
    if (disposed) return
    while (state !== 'unavailable' && inflight < CONCURRENCY) {
      const now = Date.now()
      // 取第一条「已就绪」的：队头在退避时不让它卡住整队
      const index = queue.findIndex((item) => item.notBefore <= now)
      if (index < 0) break
      run(queue.splice(index, 1)[0])
    }
    if (state !== 'unavailable' && inflight === 0 && queue.length === 0) setState('idle')
    scheduleWake()
  }

  function run(item: QueueItem) {
    inflight += 1
    setState('running')
    const controller = new AbortController()
    controllers.add(controller)
    void request(item, controller)
  }

  /** 从本次队列里摘掉，记进 failed 等 retry() 捞回来（终态失败与端点不通都走这里） */
  function giveUp(item: QueueItem) {
    known.delete(item.unit.key)
    failed.set(item.unit.key, item.unit)
    // 告诉调用方「这条不会有结果了」：待译占位得撤掉，不能留一条永远在转的扫光
    onFailure(item.unit)
  }

  function breaker() {
    if (badStreak < BREAKER_LIMIT) return
    // 熔断：队列留着（retry 后能接着跑），只是不再发请求
    setState('unavailable')
  }

  function retryable(item: QueueItem, reason: string) {
    item.attempt += 1
    if (item.attempt > BACKOFF_MS.length) {
      badStreak += 1
      console.warn(`[translate] 放弃：${reason}`)
      giveUp(item)
      breaker()
      return
    }
    item.notBefore = Date.now() + BACKOFF_MS[item.attempt - 1]
    queue.push(item)
  }

  async function request(item: QueueItem, controller: AbortController) {
    try {
      const response = await doFetch(ENDPOINT, {
        method: 'POST',
        // 不带凭据、不带来源页：请求里只应该有我们主动送出去的那段文本
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        // URLSearchParams 会自动带上 x-www-form-urlencoded（CORS 安全列表内，不触发预检）
        body: new URLSearchParams({ client: 'gtx', sl: 'auto', tl: lang, dt: 't', q: item.unit.text }),
        signal: controller.signal,
      })
      if (!response.ok) {
        if (response.status === 429 || response.status >= 500) {
          retryable(item, `HTTP ${response.status}`)
          return
        }
        badStreak += 1
        console.warn(`[translate] HTTP ${response.status}`)
        giveUp(item)
        breaker()
        return
      }
      const parsed = parseTranslateResponse(await response.json())
      if (!parsed) {
        badStreak += 1
        console.warn('[translate] 响应形状不符')
        giveUp(item)
        breaker()
        return
      }
      badStreak = 0
      onResult(item.unit, parsed)
    } catch (error) {
      // 主动取消（换书 / 关开关）不算失败
      if (disposed || controller.signal.aborted) return
      // fetch 抛错 = 到不了端点（离线 / 被拦 / DNS）：这不是「这一段失败」，是端点不通，
      // 立即熔断；在飞的这一条要放回 failed，否则 retry() 之后它就永远丢了。
      console.warn(`[translate] 端点不可达：${String((error as Error)?.message ?? error)}`)
      giveUp(item)
      setState('unavailable')
    } finally {
      inflight -= 1
      controllers.delete(controller)
      pump()
    }
  }

  function enqueue(units: TranslateUnit[]) {
    if (disposed) return
    let added = 0
    for (const unit of units) {
      if (known.has(unit.key) || failed.has(unit.key)) continue
      // 成本闸门：单次打开一本书的送翻条数封顶（畸形文档不该把用户的 IP 打进限流名单）
      if (known.size >= MAX_UNITS_PER_DOCUMENT) break
      known.add(unit.key)
      queue.push({ unit, attempt: 0, notBefore: 0 })
      added += 1
    }
    if (added > 0) pump()
  }

  return {
    enqueue,
    retry() {
      if (disposed) return
      badStreak = 0
      const back = [...failed.values()]
      failed.clear()
      if (state === 'unavailable') setState('idle')
      enqueue(back)
      pump()
    },
    getState: () => state,
    dispose() {
      disposed = true
      queue.length = 0
      known.clear()
      failed.clear()
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      for (const controller of controllers) controller.abort()
      controllers.clear()
      inflight = 0
    },
  }
}

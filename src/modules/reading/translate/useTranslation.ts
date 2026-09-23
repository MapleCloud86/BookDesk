/* ============================================================
   阅读器双语翻译 · React 侧

   只做三件事：
     1. 用 IntersectionObserver 找出「视口 ± 预取带」里的正文块（懒翻，不整本预译
        —— 一本书的 blocks 是全书的，几十万字符）；
     2. 命中通用 KV 缓存就直接出译文，没命中才交给引擎；
     3. 结果按 rAF 合批提交，并在提交后叫阅读器 realign 一次
        —— 横向翻页是 CSS 多列，插内容不会触发 ResizeObserver，位置只能显式恢复。

   译文不可批注：批注锚定的是英文原文，选中译文不该生成一条渲染不出来的划线。
   ============================================================ */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Block } from '@/platform/contracts'
import { loadKey, saveKey } from '@/platform/storage/kv'
import {
  blockUnits,
  createTranslateEngine,
  DEFAULT_TARGET,
  shouldTranslate,
  type EngineState,
  type TranslateEngine,
  type TranslateUnit,
} from './engine'

export interface TransEntry {
  state: 'pending' | 'ready'
  /** pending 时为空串 */
  text: string
}

export type TransState = 'off' | EngineState

export interface TranslationApi {
  entries: Map<string, TransEntry>
  state: TransState
  /** 本次会话已拿到译文的条数（缓存命中也算） */
  done: number
  /** 本次会话终态失败的条数（重试用它决定要不要给入口） */
  failed: number
  retry: () => void
}

/** 缓存条目：带 src，原文变了（重新导入 / 换版本）自然失效，不需要版本号 */
interface CachedTranslation {
  src: string
  text: string
  skip?: boolean
}

const CACHE_PREFIX = 'translate'

function cacheKey(lang: string, documentId: string, key: string): string {
  return `${CACHE_PREFIX}:${lang}:${documentId}:${key}`
}

export function useTranslation({
  enabled,
  documentId,
  blocks,
  viewportRef,
  onCommit,
  lang = DEFAULT_TARGET,
}: {
  enabled: boolean
  documentId: string
  blocks: Block[]
  viewportRef: RefObject<HTMLElement>
  /** 译文提交后重新对齐阅读位置（usePagination 的 realign） */
  onCommit: () => void
  lang?: string
}): TranslationApi {
  const [entries, setEntries] = useState<Map<string, TransEntry>>(() => new Map())
  const [state, setState] = useState<TransState>('off')
  const [done, setDone] = useState(0)
  const [failed, setFailed] = useState(0)

  const entriesRef = useRef<Map<string, TransEntry>>(new Map())
  const seenRef = useRef<Set<string>>(new Set())
  const documentRef = useRef<string | null>(null)
  const doneRef = useRef(0)
  const failedRef = useRef(0)
  const stateRef = useRef<TransState>('off')
  const engineRef = useRef<TranslateEngine | null>(null)
  /** 换代计数：换书 / 关开关后，上一代的异步回调一律作废 */
  const generationRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  /** 缓存写失败只提示一次（见下面 remember 的注释） */
  const cacheWarnedRef = useRef(false)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  useEffect(() => {
    const generation = generationRef.current + 1
    generationRef.current = generation
    const viewport = viewportRef.current

    engineRef.current?.dispose()
    engineRef.current = null
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    // 换书才丢结果；只是关开关的话留着，再打开立刻可见（也省掉一轮重译）
    if (documentRef.current !== documentId) {
      documentRef.current = documentId
      entriesRef.current = new Map()
      seenRef.current = new Set()
      doneRef.current = 0
      failedRef.current = 0
      setEntries(new Map())
      setDone(0)
      setFailed(0)
    }

    if (!enabled || !viewport) {
      stateRef.current = 'off'
      setState('off')
      return
    }

    // StrictMode 会把本效果跑两遍：上一遍可能已经认领了若干块、塞进了那个已经被
    // dispose 的引擎。把「还没有结果」的认领全部退回，等这一遍重新认领
    // （IntersectionObserver 对每个被观察目标都会补一次初始回调，所以退回去不会漏）。
    for (const [key, entry] of entriesRef.current) {
      if (entry.state === 'pending') {
        entriesRef.current.delete(key)
        seenRef.current.delete(key)
      }
    }

    stateRef.current = 'idle'
    setState('idle')

    const flush = () => {
      rafRef.current = null
      if (generation !== generationRef.current) return
      setEntries(new Map(entriesRef.current))
      setState(stateRef.current)
      setDone(doneRef.current)
      setFailed(failedRef.current)
    }
    const schedule = () => {
      if (rafRef.current !== null) return
      rafRef.current = requestAnimationFrame(flush)
    }

    const engine = createTranslateEngine({
      lang,
      /**
       * 缓存写失败（配额不足 / 隐私模式）此前是 `void saveKey(...)` 直接丢掉的：
       * 界面上仍写着「缓存在本机」，实际每次打开都重打一遍网络。这里至少吭一声，
       * 并且不再继续尝试写 —— 一次失败就不会自己好，别让每段译文都撞一遍。
       */
      onResult: (unit, result) => {
        if (generation !== generationRef.current) return
        const remember = (value: CachedTranslation) => {
          if (cacheWarnedRef.current) return
          void saveKey(cacheKey(lang, documentId, unit.key), value).then((ok) => {
            if (ok || cacheWarnedRef.current) return
            cacheWarnedRef.current = true
            console.warn('[translate] 译文缓存写入失败（本地空间不足或被浏览器限制）：本轮不再缓存，译文只在当前页面有效')
          })
        }
        if (result.skip) {
          // 端点判定源文是中文：撤掉占位，否则那条扫光会一直转（缓存命中那条路径本来就不落占位）
          entriesRef.current.delete(unit.key)
          remember({ src: unit.text, text: '', skip: true })
          schedule()
          return
        }
        entriesRef.current.set(unit.key, { state: 'ready', text: result.text })
        doneRef.current += 1
        remember({ src: unit.text, text: result.text })
        schedule()
      },
      onFailure: (unit) => {
        if (generation !== generationRef.current) return
        // 这一条不会再有结果：撤掉占位（否则扫光会一直转），记一笔让工具栏给出重试
        entriesRef.current.delete(unit.key)
        failedRef.current += 1
        schedule()
      },
      onState: (next) => {
        if (generation !== generationRef.current) return
        stateRef.current = next
        schedule()
      },
    })
    engineRef.current = engine

    const byId = new Map(blocks.map((block) => [block.id, block]))

    const resolve = async (blockId: string) => {
      const block = byId.get(blockId)
      if (!block) return
      // 先认领键再 await：同一个块被连续两次可见时不会重复读缓存。
      // 待译占位也在这里同步落下 —— 只认领不落占位的话，换代回滚（见上方）看不见它，
      // 那条键就会被永久占着：既不重译、也不显示。
      const fresh: TranslateUnit[] = []
      for (const unit of blockUnits(block)) {
        if (seenRef.current.has(unit.key)) continue
        seenRef.current.add(unit.key)
        if (!shouldTranslate(unit.text)) continue
        entriesRef.current.set(unit.key, { state: 'pending', text: '' })
        fresh.push(unit)
      }
      if (fresh.length === 0) return
      const cached = await Promise.all(
        fresh.map((unit) => loadKey<CachedTranslation>(cacheKey(lang, documentId, unit.key))),
      )
      if (generation !== generationRef.current) return
      const network: TranslateUnit[] = []
      for (let i = 0; i < fresh.length; i += 1) {
        const hit = cached[i]
        const unit = fresh[i]
        if (hit && hit.src === unit.text) {
          if (hit.skip) entriesRef.current.delete(unit.key)
          else {
            entriesRef.current.set(unit.key, { state: 'ready', text: hit.text })
            doneRef.current += 1
          }
          continue
        }
        network.push(unit)
      }
      schedule()
      if (network.length > 0) engine.enqueue(network)
    }

    const observer = new IntersectionObserver(
      (observed) => {
        if (generation !== generationRef.current) return
        const view = viewport.getBoundingClientRect()
        // 离视口越近越先翻：横向优先（翻页模式下先补相邻页，纵向模式下 dy 自然占主导）
        const rank = (rect: DOMRect) => {
          const dx = Math.max(0, rect.left - view.right, view.left - rect.right)
          const dy = Math.max(0, rect.top - view.bottom, view.top - rect.bottom)
          return dx * 2 + dy
        }
        const hits = observed
          .filter((entry) => entry.isIntersecting)
          .map((entry) => ({ el: entry.target as HTMLElement, d: rank(entry.boundingClientRect) }))
          .sort((a, b) => a.d - b.d)
        for (const { el } of hits) {
          const blockId = el.dataset.blockId
          if (blockId) void resolve(blockId)
        }
      },
      // 上下各留 0.8 屏、左右各留 1 页：读到哪儿，下一段差不多已经译好
      { root: viewport, rootMargin: '80% 100% 80% 100%', threshold: 0 },
    )
    for (const node of viewport.querySelectorAll<HTMLElement>('[data-block-id]')) observer.observe(node)

    return () => {
      observer.disconnect()
      engine.dispose()
      if (engineRef.current === engine) engineRef.current = null
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [enabled, documentId, blocks, lang, viewportRef])

  // 译文入场会让版面变高 / 变长：每一批提交后重新对齐一次。
  // 纵向滚动有原生 scroll anchoring + ResizeObserver 兜着，横向翻页只能靠这一手。
  const mountedRef = useRef(false)
  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    commitRef.current()
  }, [entries])

  const retry = useCallback(() => {
    if (!engineRef.current) return
    stateRef.current = 'idle'
    failedRef.current = 0
    setState('idle')
    setFailed(0)
    engineRef.current.retry()
  }, [])

  return useMemo(
    () => ({ entries, state, done, failed, retry }),
    [entries, state, done, failed, retry],
  )
}

/* ============================================================
   阅读器双语翻译 · 模块内端口

   只服务 reading 模块内部（阅读器本体，以及将来可能出现的阅读面板）：
   翻译是阅读器的一项能力，不是平台的通用服务，因此**不**从这里对外
   暴露给别的模块，也不进 platform。
   ============================================================ */

export { useTranslation } from './useTranslation'
export type { TransEntry, TransState, TranslationApi } from './useTranslation'

/** 渲染侧要用同一套键，否则「有没有译文」两边对不上（键的生成规则住在 engine.ts） */
export { inlineKey, unitKeys } from './engine'

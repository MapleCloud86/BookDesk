/* EPUB 样式只作为层次提示：不挂载样式、不执行脚本、不复制任意 CSS。 */
import type { Block } from '@/platform/contracts'

type Presentation = NonNullable<Block['presentation']>
function declarations(text: string): Record<string, string> {
  return Object.fromEntries(text.split(';').flatMap((part) => {
    const colon = part.indexOf(':')
    return colon < 0 ? [] : [[part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim().toLowerCase().replace(/\s*!important$/, '')]]
  }))
}

type Rule = { selector: string; values: Record<string, string> }
const ruleCache = new Map<string, Rule[]>()
const PRESENTATION_KEYS = new Set(['text-align', 'font-size', 'font-weight'])
function parseRules(css: string): Rule[] {
  const cached = ruleCache.get(css)
  if (cached) return cached
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((rule) => !rule[1].includes('@'))
    .map((rule) => ({ selector: rule[1].trim(), values: Object.fromEntries(Object.entries(declarations(rule[2])).filter(([key]) => PRESENTATION_KEYS.has(key))) }))
    .filter((rule) => Object.keys(rule.values).length > 0)
  // 同一出版物的章节通常共用同一份大样式表，编译一次即可；限制缓存避免留住多本书。
  if (ruleCache.size >= 8) ruleCache.delete(ruleCache.keys().next().value!)
  ruleCache.set(css, rules)
  return rules
}

export function presentationReader(css: string, chapter: Document) {
  const rules = parseRules(css)
  // 标准模式下 class 精确匹配；HTML 兼容模式的大小写规则交回浏览器。
  const byClass = chapter.compatMode === 'BackCompat' ? null : new Map<string, Element[]>()
  if (byClass) {
    for (const el of chapter.querySelectorAll('[class]')) {
      for (const name of new Set((el.getAttribute('class') || '').split(/[\t\n\f\r ]+/).filter(Boolean))) {
        const elements = byClass.get(name)
        if (elements) elements.push(el)
        else byClass.set(name, [el])
      }
    }
  }
  // 出版物往往定义上千个 class，单章只用其中几个；简单 class 直接查索引，
  // 复杂选择器仍交给浏览器。合并按原规则顺序，保留现有覆盖语义。
  const matched = new WeakMap<Element, Record<string, string>>()
  for (const rule of rules) {
    try {
      const simpleClass = /^\.([a-zA-Z_][\w-]*)$/.exec(rule.selector)
      const elements = simpleClass
        ? byClass ? byClass.get(simpleClass[1]) || [] : chapter.getElementsByClassName(simpleClass[1])
        : chapter.querySelectorAll(rule.selector)
      for (const el of elements) matched.set(el, { ...matched.get(el), ...rule.values })
    } catch { /* 不支持的 CSS 选择器不影响正文 */ }
  }
  return (el: Element, text: string): Presentation | undefined => {
    const values = { ...matched.get(el), ...declarations(el.getAttribute('style') || '') }
    const semantic = `${el.getAttribute('epub:type') || ''} ${el.getAttribute('role') || ''} ${el.getAttribute('class') || ''}`
    const presentation: Presentation = {}
    if (values['text-align'] === 'center' || values['text-align'] === 'right') presentation.align = values['text-align']
    const size = /^((?:\d+(?:\.\d*)?|\.\d+))(em|rem|px|pt)$/.exec(values['font-size'] || '')
    const scale = size ? Number(size[1]) / (size[2] === 'px' ? 16 : size[2] === 'pt' ? 12 : 1) : 1
    if (/(?:^|[\s_-])(?:subtitle|doc-subtitle)(?:$|[\s_-])/i.test(semantic)) presentation.role = 'subtitle'
    else if (/(?:^|[\s_-])(?:title|chapter-title)(?:$|[\s_-])/i.test(semantic)) presentation.role = 'title'
    else if (/(?:^|[\s_-])(?:epigraph|dedication)(?:$|[\s_-])/i.test(semantic)) presentation.role = 'epigraph'
    else if (/(?:^|[\s_-])(?:caption|footnote|doc-footnote)(?:$|[\s_-])/i.test(semantic)) presentation.role = 'caption'
    else if (text.length < 120 && scale >= 1.5) presentation.role = 'title'
    else if (text.length < 120 && scale >= 1.2 && /bold|^[6-9]00$/.test(values['font-weight'] || '')) presentation.role = 'subtitle'
    else if (scale < 0.8) presentation.role = 'caption'
    return Object.keys(presentation).length ? presentation : undefined
  }
}

/* ============================================================
   书籍实体的 @ 引用解析
   统一规则：@《书名》——输入框插入、正文渲染、发给模型的上下文共用一套
   ============================================================ */

export interface MentionMatch {
  /** @ 的起始下标 */
  start: number
  /** 右书名号之后的下标 */
  end: number
  title: string
}

const MENTION_RE = /@《([^》\n]{1,80})》/g

/** 找出文本里全部 @《书名》 */
export function parseMentions(text: string): MentionMatch[] {
  const out: MentionMatch[] = []
  MENTION_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = MENTION_RE.exec(text)) !== null) {
    out.push({ start: m.index, end: m.index + m[0].length, title: m[1] })
  }
  return out
}

/** 输入框当前是否处于「@ 唤起」状态：返回弹层需要的下标与查询词 */
export function activeMentionQuery(
  value: string,
  caret: number,
): { start: number; query: string } | null {
  const before = value.slice(0, caret)
  // @ 之后不能再出现 @ / 空格 / 书名号，否则视为普通文本
  const m = /@([^@\s《》]*)$/.exec(before)
  if (!m) return null
  const start = before.length - m[0].length
  // 前面若是字母数字（邮箱之类）就不触发
  const prev = value[start - 1]
  if (prev && /[A-Za-z0-9@]/.test(prev)) return null
  return { start, query: m[1] }
}

/** 把 @查询词 替换成 @《书名》 并给出新的光标位置 */
export function insertMention(
  value: string,
  caret: number,
  start: number,
  title: string,
): { value: string; caret: number } {
  const token = `@《${title}》`
  const next = `${value.slice(0, start)}${token} ${value.slice(caret)}`
  return { value: next, caret: start + token.length + 1 }
}

/** 取出文本里提到的书名（去重，保持出现顺序） */
export function mentionTitles(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of parseMentions(text)) {
    if (!seen.has(m.title)) {
      seen.add(m.title)
      out.push(m.title)
    }
  }
  return out
}

/** 按书名在书库里解析出实体（保序去重） */
export function resolveMentions<T extends { id: string; title: string }>(
  text: string,
  books: T[],
): { title: string; book?: T }[] {
  return mentionTitles(text).map((title) => ({
    title,
    book: resolveBookByTitle(title, books),
  }))
}

/* ---------------- 书名解析：模型写的是「简称」，库里存的是全称 ---------------- */

/**
 * 归一化：全角转半角、去掉空白与各类标点。
 * 用于把「模型写法」和「库内标题」对齐 —— 两边常在标点上不一致
 * （`了不起的我` vs `了不起的我：自我发展的心理学`）。
 */
function normalizeTitle(value: string): string {
  return value
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(
      /[\s《》〈〉「」『』【】\[\]()（）""''"':：;；·・+＋*＊\-—_.,，。!！?？、|｜/／~～]/g,
      '',
    )
    .toLowerCase()
}

/** 主标题：导入书的标题常写成「主标题：副标题」或「主标题 (丛书名)」 */
function mainTitle(title: string): string {
  const cut = title.split(/[:：(（\[【|｜]/)[0]
  return cut.trim() || title
}

/**
 * 把一段书名解析成书库里的书。
 *
 * 为什么不能只做相等比较：模型是从工具结果里读到全称、再用自己的话简称的
 * （实测 `携驴旅行记 (译文随笔)` → 《携驴旅行记》、
 * `创新设计:如何打造赢得用户的产品、服务与商业模式` → 《创新设计》），
 * 只比相等会让绝大多数书籍实体渲染不出来。
 *
 * 逐级放宽：精确 → 归一化相等 → 主标题相等 → 包含关系；
 * **歧义（命中多本且无法区分）一律返回 undefined**，由调用方保持原文 ——
 * 宁可不成芯片，也不要挂上一本错的书。
 */
export function resolveBookByTitle<T extends { id: string; title: string }>(
  mention: string,
  books: T[],
): T | undefined {
  const raw = mention.trim()
  if (!raw) return undefined
  const exact = books.find((b) => b.title === raw)
  if (exact) return exact

  const n = normalizeTitle(raw)
  if (n.length < 2) return undefined
  const norm = books.map((b) => ({ b, n: normalizeTitle(b.title), main: normalizeTitle(mainTitle(b.title)) }))

  const equal = norm.filter((x) => x.n === n)
  if (equal.length === 1) return equal[0].b

  const byMain = norm.filter((x) => x.main === n)
  if (byMain.length === 1) return byMain[0].b

  // 库内标题含提及（模型省掉了副标题），或提及含库内主标题（模型写得更长）
  const contains = norm.filter((x) => x.n.includes(n) || (x.main.length >= 2 && n.includes(x.main)))
  if (contains.length === 1) return contains[0].b
  const starts = contains.filter((x) => x.n.startsWith(n))
  if (starts.length === 1) return starts[0].b

  return undefined
}

/* ---------------- 整体删除：芯片不能被拆成文字 ---------------- */

/** 光标左侧紧邻的芯片（@《书名》），返回它的区间 */
export function tokenBefore(text: string, caret: number): MentionMatch | null {
  const before = text.slice(0, caret)
  const m = /@《[^》\n]{1,80}》$/.exec(before)
  if (!m) return null
  return { start: caret - m[0].length, end: caret, title: m[0].slice(2, -1) }
}

/** 光标右侧紧邻的芯片 */
export function tokenAfter(text: string, caret: number): MentionMatch | null {
  const m = /^@《([^》\n]{1,80})》/.exec(text.slice(caret))
  if (!m) return null
  return { start: caret, end: caret + m[0].length, title: m[1] }
}

/** 把区间扩到整块芯片：选区只要碰到芯片，就连同整个芯片一起删 */
export function expandToTokens(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } {
  let s = start
  let e = end
  for (const m of parseMentions(text)) {
    if (m.end > s && m.start < e) {
      s = Math.min(s, m.start)
      e = Math.max(e, m.end)
    }
  }
  return { start: s, end: e }
}

/**
 * 退格 / 删除键：命中芯片则整体删除。
 * 返回 null 表示不拦截（交给原生行为）。
 */
export function deleteTokenByKey(
  value: string,
  selStart: number,
  selEnd: number,
  direction: 'backspace' | 'delete',
): { value: string; caret: number } | null {
  // 有选区：只要碰到芯片就整块删
  if (selStart !== selEnd) {
    const { start, end } = expandToTokens(value, selStart, selEnd)
    if (start === selStart && end === selEnd) return null
    return { value: value.slice(0, start) + value.slice(end), caret: start }
  }
  const token = direction === 'backspace' ? tokenBefore(value, selStart) : tokenAfter(value, selStart)
  if (!token) return null
  return { value: value.slice(0, token.start) + value.slice(token.end), caret: token.start }
}

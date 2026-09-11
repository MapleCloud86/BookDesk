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
    book: books.find((b) => b.title === title),
  }))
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

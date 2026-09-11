import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BookMention, BookRef } from './BookRef'
import s from './markdown.module.css'

/* ============================================================
   Markdown 渲染（零依赖）
   结构与排版对齐 DSH 对话正文：
   标题 700 21/19/18 … · 段落 margin 16 · 列表 padding-left 18 · 行内 code 6px 圆角
   围栏代码块 12px 圆角 + 顶部 banner（语言 + 复制）· 表格 13px
   ============================================================ */

/* ---------------- 行内 ---------------- */

const INLINE_RE = new RegExp(
  [
    '(`[^`]+`)', // 1 行内代码
    '(\\*\\*[^*]+\\*\\*)', // 2 粗体
    '(__[^_]+__)', // 3 粗体
    '(\\*[^*]+\\*)', // 4 斜体
    '(_[^_]+_)', // 5 斜体
    '(~~[^~]+~~)', // 6 删除线
    '(!?\\[[^\\]]*\\]\\([^)\\s]+\\))', // 7 链接/图片
    '(https?://[^\\s<>()]+)', // 8 自动链接
    '(@《[^》\n]{1,80}》)', // 9 书籍实体（显式提及），如 @《书名》
    '(《[^》\n]{1,80}》)', // 10 书籍实体（模型自然写出的书名），命中书库才成卡片
  ].join('|'),
  'g',
)

/** 书籍实体的呈现：card = 助手回答里的卡片；full = 表格等窄容器里的紧凑芯片 */
type BookVariant = 'card' | 'full'

function renderInline(text: string, keyPrefix: string, bookVariant: BookVariant = 'card'): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  // 每次调用都用独立的正则实例：递归渲染（粗体/斜体里再含行内语法）不会踩到共享的 lastIndex
  const re = new RegExp(INLINE_RE.source, 'g')
  let i = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const token = m[0]
    const key = `${keyPrefix}-i${i++}`
    if (token.startsWith('`')) {
      out.push(
        <code key={key} className={s.inlineCode}>
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('**') || token.startsWith('__')) {
      out.push(<strong key={key}>{renderInline(token.slice(2, -2), key, bookVariant)}</strong>)
    } else if (token.startsWith('~~')) {
      out.push(<del key={key}>{renderInline(token.slice(2, -2), key)}</del>)
    } else if (token.startsWith('*') || token.startsWith('_')) {
      out.push(<em key={key}>{renderInline(token.slice(1, -1), key, bookVariant)}</em>)
    } else if (token.startsWith('![')) {
      out.push(
        <img key={key} className={s.image} src={token.slice(2, token.indexOf(']'))} alt="" />,
      )
    } else if (token.startsWith('[')) {
      const close = token.indexOf('](')
      const label = token.slice(1, close)
      const href = token.slice(close + 2, -1)
      out.push(
        <a key={key} className={s.link} href={href} target="_blank" rel="noreferrer noopener">
          {label}
        </a>,
      )
    } else if (token.startsWith('@《')) {
      // 用户/模型显式写的 @《书名》：查不到也给失效样式（是「提及」而非普通引文）
      out.push(<BookRef key={key} title={token.slice(2, -1)} />)
    } else if (token.startsWith('《')) {
      // 自然写出的《书名》：命中书库才渲染，否则保持原文
      out.push(<BookMention key={key} title={token.slice(1, -1)} variant={bookVariant} />)
    } else if (token.startsWith('http')) {
      out.push(
        <a key={key} className={s.link} href={token} target="_blank" rel="noreferrer noopener">
          {token}
        </a>,
      )
    } else {
      out.push(token)
    }
    last = m.index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/* ---------------- 块级 ---------------- */

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'para'; lines: string[] }
  | { type: 'code'; lang: string; code: string }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'hr' }

function splitRow(line: string): string[] {
  return line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((c) => c.trim())
}

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  let para: string[] = []

  const flushPara = () => {
    if (para.length) {
      blocks.push({ type: 'para', lines: para })
      para = []
    }
  }

  while (i < lines.length) {
    const line = lines[i]

    // 围栏代码块
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)\s*$/.exec(line)
    if (fence) {
      flushPara()
      const marker = fence[1][0]
      const lang = fence[2] ?? ''
      const body: string[] = []
      i += 1
      while (i < lines.length && !new RegExp(`^\\s*${marker}{3,}\\s*$`).test(lines[i])) {
        body.push(lines[i])
        i += 1
      }
      i += 1
      blocks.push({ type: 'code', lang, code: body.join('\n') })
      continue
    }

    // 分割线
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara()
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    // 标题
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      flushPara()
      blocks.push({ type: 'heading', level: h[1].length, text: h[2].trim() })
      i += 1
      continue
    }

    // 表格：当前行含 | 且下一行是分隔行
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
      flushPara()
      const head = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]))
        i += 1
      }
      blocks.push({ type: 'table', head, rows })
      continue
    }

    // 引用
    if (/^\s*>\s?/.test(line)) {
      flushPara()
      const inner: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        inner.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'quote', blocks: parseBlocks(inner.join('\n')) })
      continue
    }

    // 列表
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (li) {
      flushPara()
      const ordered = /\d/.test(li[2])
      const items: string[] = []
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i])
        if (m) {
          items.push(m[3])
          i += 1
          continue
        }
        // 续行（缩进且不是新块）
        if (items.length > 0 && /^\s{2,}\S/.test(lines[i]) && !/^\s*(```|>|#{1,6}\s)/.test(lines[i])) {
          items[items.length - 1] += `\n${lines[i].trim()}`
          i += 1
          continue
        }
        break
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }

    // 空行
    if (line.trim() === '') {
      flushPara()
      i += 1
      continue
    }

    para.push(line)
    i += 1
  }
  flushPara()
  return blocks
}

/* ---------------- 代码块（banner + 复制） ---------------- */

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = () => {
    void navigator.clipboard?.writeText(code)
    setCopied(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1200)
  }

  return (
    <div className={s.codeBlock}>
      <div className={s.codeBanner}>
        <span className={s.codeLang}>{lang || 'text'}</span>
        <button className={s.codeCopy} onClick={copy}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className={s.codePre}>
        <code>{code}</code>
      </pre>
    </div>
  )
}

/* ---------------- 渲染 ---------------- */

function renderBlocks(blocks: Block[], keyPrefix: string): ReactNode[] {
  return blocks.map((b, idx) => {
    const key = `${keyPrefix}-b${idx}`
    switch (b.type) {
      case 'heading': {
        const Tag = (`h${Math.min(6, b.level)}`) as 'h1'
        return (
          <Tag key={key} className={s.heading} data-level={b.level}>
            {renderInline(b.text, key)}
          </Tag>
        )
      }
      case 'para':
        return (
          <p key={key} className={s.para}>
            {b.lines.map((l, li) => (
              <span key={`${key}-l${li}`}>
                {li > 0 && <br />}
                {renderInline(l, `${key}-l${li}`)}
              </span>
            ))}
          </p>
        )
      case 'code':
        return <CodeBlock key={key} lang={b.lang} code={b.code} />
      case 'quote':
        return (
          <blockquote key={key} className={s.quote}>
            {renderBlocks(b.blocks, key)}
          </blockquote>
        )
      case 'list': {
        const Tag = b.ordered ? 'ol' : 'ul'
        return (
          <Tag key={key} className={s.list}>
            {b.items.map((it, ii) => {
              const task = /^\[( |x|X)\]\s+/.exec(it)
              const text = task ? it.slice(task[0].length) : it
              return (
                <li key={`${key}-i${ii}`} className={s.listItem}>
                  {task ? (
                    <input type="checkbox" checked={task[1].toLowerCase() === 'x'} readOnly />
                  ) : null}
                  {renderInline(text, `${key}-i${ii}`)}
                </li>
              )
            })}
          </Tag>
        )
      }
      case 'table':
        return (
          <div key={key} className={s.tableScroll}>
            <table className={s.table}>
              <thead>
                <tr>
                  {b.head.map((h, hi) => (
                    <th key={hi}>{renderInline(h, `${key}-h${hi}`, 'full')}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, ci) => (
                      <td key={ci}>{renderInline(c, `${key}-r${ri}c${ci}`, 'full')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      case 'hr':
        return <hr key={key} className={s.hr} />
    }
  })
}

export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text])
  return <div className={s.md}>{renderBlocks(blocks, 'md')}</div>
}

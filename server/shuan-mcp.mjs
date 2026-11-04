#!/usr/bin/env node
/**
 * 书案 · MCP stdio 服务器（M2）
 *
 * 由 dsh 的 @deepseek-ai/dsh-mcp-client 按 shuan.patch.yml 里的配置以子进程方式拉起，
 * 把书案的只读工具与「动作建议」暴露成模型可原生调用的 MCP 工具。
 *
 * 数据在浏览器（IndexedDB）里，所以本进程不自己执行任何工具：
 *   工具调用 → POST ${SHUAN_BRIDGE_URL}/tool-call → 桥经 SSE 转交浏览器执行
 *            → 浏览器 POST /api/tool-result → 桥回填 → 本进程返回 MCP 结果
 *
 * 协议层是手写的：MCP 的 stdio 传输就是「每行一个 JSON-RPC 2.0 对象」，
 * 本项目只需要 initialize / tools/list / tools/call 三个方法，因此不引第三方依赖
 * （npm 在沙箱里也不可用）。日志一律走 stderr —— stdout 是协议专用通道。
 */
import { createInterface } from 'node:readline'

const BRIDGE = (process.env.SHUAN_BRIDGE_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '')
const VERSION = '0.1.0'
/** 与 dsh 侧客户端（@modelcontextprotocol/sdk 1.30.0）对齐的协议版本 */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07']
const DEFAULT_PROTOCOL = '2025-11-25'
/** 单次工具调用的等待上限（与 patch 里的 toolCallTimeoutMs 配合） */
const CALL_TIMEOUT_MS = Number(process.env.SHUAN_TOOL_TIMEOUT_MS || 30000)

function log(msg) {
  process.stderr.write(`[shuan-mcp] ${msg}\n`)
}

/* ============================================================
   工具定义：模型看到的就是这里的 name / description / inputSchema
   执行体在浏览器（src/modules/agent/tools.ts 的 runTool），
   这里是「模型侧契约」，两边的参数名必须一致。
   ============================================================ */

const FILTER_RULE = {
  type: 'object',
  properties: {
    field: {
      type: 'string',
      description:
        '字段名：title/author/publisher/category/format/tags/progress/rating/publishedYear/language/isbn/fileSize/addedAt/lastOpenedAt/noteCount/wordCount/hasContent',
    },
    op: {
      type: 'string',
      enum: [
        'contains', 'notContains', 'equals', 'startsWith', 'endsWith', 'empty', 'notEmpty',
        'is', 'isNot', 'anyOf', 'allOf', 'noneOf', 'eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between',
      ],
      description: '运算符；数值/日期区间用 between 且 value:[min,max]',
    },
    value: { description: '条件值（字符串 / 数字 / 数组）' },
  },
  required: ['field', 'op'],
}

const SORT_RULE = {
  type: 'object',
  properties: {
    field: { type: 'string', description: '排序字段（同 filters.field）' },
    dir: { type: 'string', enum: ['asc', 'desc'] },
  },
  required: ['field'],
}

const ACTION_DOC = `动作对象（kind + 各自字段）：
- {"kind":"tag-books","bookIds":["..."],"tags":["待读"]}
- {"kind":"untag-books","bookIds":["..."],"tags":["待读"]}
- {"kind":"set-category","bookIds":["..."],"categoryId":"分类 id"}
- {"kind":"set-categories","items":[{"bookId":"...","categoryId":"..."}]}
- {"kind":"create-category","name":"分类名","bookIds":["..."]}
- {"kind":"set-rating","bookIds":["..."],"rating":4}
- {"kind":"set-progress","bookIds":["..."],"progress":0.5}
- {"kind":"add-note","bookId":"...","quote":"原文摘录","note":"我的笔记","color":"accent|gold|structural"}
- {"kind":"update-note","noteId":"ann-...","note":"新内容"}
- {"kind":"delete-note","noteId":"ann-..."}
- {"kind":"delete-books","bookIds":["..."]}
- {"kind":"library.query","search":"关键词","filters":[{"field":"rating","op":"gte","value":4}],"join":"and","sort":[{"field":"addedAt","dir":"desc"}],"groupBy":"category"}
id 只能取自工具结果里真实出现过的集合，绝不编造。`

const TOOLS = [
  {
    name: 'library.search',
    description:
      '按任意字段筛选/排序/分组书库（与图书馆页同一套查询模型）。返回命中数、生效条件与前 N 本明细。需要事实（某批书、某字段分布）时先用它。',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: '全文关键词（可空）' },
        filters: { type: 'array', items: FILTER_RULE, description: '条件数组，默认按 join 组合' },
        join: { type: 'string', enum: ['and', 'or'], description: '默认 and' },
        sort: { type: 'array', items: SORT_RULE },
        groupBy: { type: 'string', description: '分组字段，或 none' },
        limit: { type: 'number', description: '返回条数上限（默认 40）' },
      },
    },
  },
  {
    name: 'library.stats',
    description: '书库统计：总数、未读/在读/读完、按分类与格式分布、批注数。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'book.get',
    description: '取一本书的全部字段（含描述、ISBN、字数、批注数、正文块数）。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '书籍 id' } },
      required: ['id'],
    },
  },
  {
    name: 'book.outline',
    description: '取一本书的目录（标题层级与块 id）。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '书籍 id' } },
      required: ['id'],
    },
  },
  {
    name: 'book.content',
    description:
      '分页读取正文（按块）：用 offset/limit 翻页，或用 grep 在正文里搜关键词。引用原文前必须先读；返回的块 id 可用于 add-note 定位。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '书籍 id' },
        offset: { type: 'number', description: '起始块（默认 0）' },
        limit: { type: 'number', description: '块数（默认 20）' },
        grep: { type: 'string', description: '关键词（可选）' },
      },
      required: ['id'],
    },
  },
  {
    name: 'notes.list',
    description: '列出批注（可限定某本书），返回 id、原文摘录、我的笔记、时间。',
    inputSchema: {
      type: 'object',
      properties: {
        bookId: { type: 'string', description: '可选：限定书籍 id' },
        limit: { type: 'number', description: '条数（默认 30）' },
      },
    },
  },
  {
    name: 'notes.search',
    description: '在批注原文与笔记里搜关键词。',
    inputSchema: {
      type: 'object',
      properties: { q: { type: 'string', description: '关键词' } },
      required: ['q'],
    },
  },
  {
    name: 'session.recent',
    description: '最近若干条会话事件（用户说了什么、你回了什么、建议有没有被应用）。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: '条数（默认 12）' } },
    },
  },
  {
    name: 'ui.state',
    description: '当前界面状态：所在页签、视图、选中的书、正在生效的筛选与排序。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_actions',
    description: `向用户提交「动作建议」（书案的写操作）。它不是直接改数据：书案会把每条建议渲染成卡片，由用户按信任档确认或自动应用，并可一键撤销。
只在用户下达了指向具体对象的明确指令时才调用（如「帮我给这几本打上待读标签」「把读完的归入哲学」）。提问、查询、评价、闲聊、以及你自己觉得「顺手整理一下更好」的情况一律不要调用。
一次最多 3 条；删除类（delete-*）与界面跳转类（library.query）书案会强制要求确认。
${ACTION_DOC}`,
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          description: '建议数组，最多 3 条',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: '给人看的动作标题，例如「给未打标签的 6 本加上待读」' },
              description: { type: 'string', description: '一句话说明（可空）' },
              payload: {
                type: 'object',
                description: '动作本体，kind 与字段见工具说明里的清单',
                properties: { kind: { type: 'string' } },
                required: ['kind'],
              },
            },
            required: ['title', 'payload'],
          },
        },
      },
      required: ['actions'],
    },
  },
]

/* ============================================================
   转发：工具调用交给桥，桥再交给浏览器
   ============================================================ */

async function forward(name, args) {
  const res = await fetch(`${BRIDGE}/tool-call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(process.env.SHUAN_BRIDGE_TOKEN ? { 'X-Shuan-Bridge-Token': process.env.SHUAN_BRIDGE_TOKEN } : {}) },
    body: JSON.stringify({ name, args: args ?? {} }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new Error(`桥返回 HTTP ${res.status}`)
  if (!data.ok) throw new Error(String(data.error || '工具执行失败'))
  return String(data.content ?? '')
}

/* ============================================================
   JSON-RPC over stdio（换行分隔）
   ============================================================ */

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

async function handle(msg) {
  const { id, method, params } = msg
  // 通知（无 id）不需要回包
  const isNotification = id === undefined || id === null
  switch (method) {
    case 'initialize': {
      const asked = typeof params?.protocolVersion === 'string' ? params.protocolVersion : ''
      const version = PROTOCOL_VERSIONS.includes(asked) ? asked : DEFAULT_PROTOCOL
      reply(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'shuan-library', version: VERSION },
      })
      return
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
    case 'notifications/roots/list_changed':
      return
    case 'ping':
      if (!isNotification) reply(id, {})
      return
    case 'tools/list':
      reply(id, { tools: TOOLS })
      return
    case 'tools/call': {
      const name = String(params?.name ?? '')
      const args = params?.arguments ?? {}
      if (!TOOLS.some((t) => t.name === name)) {
        replyError(id, -32602, `未知工具：${name}`)
        return
      }
      try {
        const content = await forward(name, args)
        reply(id, { content: [{ type: 'text', text: content }] })
      } catch (error) {
        // 以 isError 结果返回而不是 JSON-RPC 错误：让模型自己看到失败原因并调整
        reply(id, {
          content: [{ type: 'text', text: `工具执行失败：${String(error?.message ?? error)}` }],
          isError: true,
        })
      }
      return
    }
    default:
      if (!isNotification) replyError(id, -32601, `未实现的方法：${String(method)}`)
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const text = line.trim()
  if (!text) return
  let msg
  try {
    msg = JSON.parse(text)
  } catch {
    log(`收到非 JSON 行，已忽略：${text.slice(0, 120)}`)
    return
  }
  void handle(msg).catch((error) => {
    log(`处理 ${String(msg?.method)} 失败：${String(error?.message ?? error)}`)
    if (msg?.id !== undefined && msg?.id !== null) replyError(msg.id, -32603, String(error?.message ?? error))
  })
})
rl.on('close', () => process.exit(0))

log(`就绪：桥=${BRIDGE}，工具 ${TOOLS.length} 个`)

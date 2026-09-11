import { documents } from '@/modules/library/seed/documents'
import type { Block, OutlineItem } from '@/platform/contracts'
import type { Book, Category } from './types'

/* ============================================================
   书案 · 种子书库
   前 3 本复用示例正文（可直接阅读），其余为带元数据的
   epub / pdf 书籍，用于演示表格 / 列表 / 卡片 / 3D 书架视图。
   ============================================================ */

const docById = new Map(documents.map((d) => [d.id, d]))
const paper = docById.get('doc-paper')!
const article = docById.get('doc-article')!
const chapter = docById.get('doc-book')!

const day = 86_400_000
const now = Date.now()

export const seedCategories: Category[] = [
  { id: 'uncategorized', name: '未分类' },
  { id: 'tech', name: '技术' },
  { id: 'literature', name: '文学' },
  { id: 'philosophy', name: '哲学' },
  { id: 'history', name: '历史' },
  { id: 'art', name: '艺术' },
]

const rawBooks: Book[] = [
  {
    id: 'doc-paper',
    title: paper.title,
    author: '沈砚之 · 陆观澜',
    format: 'text',
    category: 'tech',
    tags: ['插件化', '系统设计'],
    cover: { color: '#4a6fb5', glyph: '论', gradient: 'linear-gradient(160deg, #4a6fb5, #2f4d85)' },
    publisher: 'arXiv 预印本',
    publishedYear: 2026,
    language: '中文',
    description: paper.subtitle,
    addedAt: now - 2 * day,
    lastOpenedAt: now - 1 * day,
    progress: 0.42,
    rating: 5,
    blocks: paper.blocks,
    outline: paper.outline,
    references: paper.references,
  },
  {
    id: 'doc-article',
    title: article.title,
    author: '顾辞',
    format: 'text',
    category: 'literature',
    tags: ['方法论', '深度阅读'],
    cover: { color: '#c8503a', glyph: '读', gradient: 'linear-gradient(160deg, #c8503a, #9c3c2b)' },
    publisher: '《书案》杂志',
    publishedYear: 2025,
    language: '中文',
    description: article.subtitle,
    addedAt: now - 6 * day,
    lastOpenedAt: now - 3 * day,
    progress: 0.18,
    rating: 4,
    blocks: article.blocks,
    outline: article.outline,
  },
  {
    id: 'doc-book',
    title: chapter.title,
    author: '佚名',
    format: 'text',
    category: 'literature',
    tags: ['札记', '批注', '朱批'],
    cover: { color: '#b08a3e', glyph: '章', gradient: 'linear-gradient(160deg, #b08a3e, #85682c)' },
    publisher: '书案文库 · 线装本',
    publishedYear: 2023,
    language: '中文',
    description: chapter.subtitle,
    addedAt: now - 12 * day,
    lastOpenedAt: now - 10 * day,
    progress: 0.07,
    rating: 3,
    blocks: chapter.blocks,
    outline: chapter.outline,
  },
  {
    id: 'b-mind',
    title: '代码之外的思维',
    author: '林知远',
    format: 'epub',
    category: 'tech',
    tags: ['思维', '方法论'],
    cover: { color: '#3f7d6b', glyph: '思', gradient: 'linear-gradient(160deg, #3f7d6b, #2b5749)' },
    publisher: '异步出版',
    publishedYear: 2024,
    language: '中文',
    description: '从抽象、分解与权衡出发，谈程序员如何把工程思维迁移到更广阔的问题域。',
    addedAt: now - 8 * day,
    lastOpenedAt: now - 2 * day,
    progress: 0.63,
    rating: 5,
  },
  {
    id: 'b-poetry',
    title: '古典诗词意象词典',
    author: '叶嘉树',
    format: 'epub',
    category: 'literature',
    tags: ['诗词', '意象', '工具书'],
    cover: { color: '#8a5a9e', glyph: '诗', gradient: 'linear-gradient(160deg, #8a5a9e, #674276)' },
    publisher: '文津出版社',
    publishedYear: 2021,
    language: '中文',
    description: '以「月、雁、柳、舟」等意象为纲，串起千年的诗词血脉。',
    addedAt: now - 20 * day,
    progress: 0,
    rating: 4,
  },
  {
    id: 'b-philosophy',
    title: '世界哲学简史',
    author: '伯特兰·罗素',
    format: 'epub',
    category: 'philosophy',
    tags: ['哲学', '通识'],
    cover: { color: '#5d6b8f', glyph: '哲', gradient: 'linear-gradient(160deg, #5d6b8f, #424c68)' },
    publisher: '商务印书馆',
    publishedYear: 2018,
    language: '中文',
    description: '从泰勒斯到维特根斯坦，一部清晰而锐利的西方哲学导读。',
    addedAt: now - 30 * day,
    lastOpenedAt: now - 15 * day,
    progress: 0.31,
    rating: 5,
  },
  {
    id: 'b-history',
    title: '万历十五年',
    author: '黄仁宇',
    format: 'epub',
    category: 'history',
    tags: ['历史', '明史', '大历史观'],
    cover: { color: '#a04b3f', glyph: '史', gradient: 'linear-gradient(160deg, #a04b3f, #77362d)' },
    publisher: '中华书局',
    publishedYear: 2019,
    language: '中文',
    description: '以万历十五年（1587）为切片，剖析一个庞大帝国运转的深层逻辑。',
    addedAt: now - 40 * day,
    lastOpenedAt: now - 5 * day,
    progress: 0.88,
    rating: 5,
  },
  {
    id: 'b-design',
    title: '设计中的设计',
    author: '原研哉',
    format: 'pdf',
    category: 'art',
    tags: ['设计', '美学'],
    cover: { color: '#8f8a7e', glyph: '设', gradient: 'linear-gradient(160deg, #8f8a7e, #6b675e)' },
    publisher: '广西师范大学出版社',
    publishedYear: 2017,
    language: '中文',
    description: '设计不是装饰，而是对「日常」的重新发现。',
    addedAt: now - 25 * day,
    progress: 0,
    rating: 4,
  },
  {
    id: 'b-duree',
    title: '追忆似水年华（第一卷）',
    author: '马塞尔·普鲁斯特',
    format: 'epub',
    category: 'literature',
    tags: ['小说', '意识流'],
    cover: { color: '#6b7f8f', glyph: '忆', gradient: 'linear-gradient(160deg, #6b7f8f, #4d5c68)' },
    publisher: '译林出版社',
    publishedYear: 2020,
    language: '中文',
    description: '在贡布雷的那杯茶里，时间第一次向叙述者显形。',
    addedAt: now - 50 * day,
    progress: 0.12,
    rating: 4,
  },
  {
    id: 'b-math',
    title: '数学之美',
    author: '吴军',
    format: 'epub',
    category: 'tech',
    tags: ['数学', '科普'],
    cover: { color: '#3e8f8a', glyph: '数', gradient: 'linear-gradient(160deg, #3e8f8a, #2c6a66)' },
    publisher: '人民邮电出版社',
    publishedYear: 2022,
    language: '中文',
    description: '用搜索、加密、语音识别背后的数学，讲清「算法」如何塑造世界。',
    addedAt: now - 15 * day,
    lastOpenedAt: now - 1 * day,
    progress: 0.55,
    rating: 4,
  },
]

/* 为未收录正文的示例书目生成「样章」占位内容，保证打开即可读 */
const SAMPLE_CONTENT: Record<string, { title: string; paras: string[] }> = {
  'b-mind': {
    title: '样章 · 抽象：读代码与读问题',
    paras: [
      '抽象不是把复杂变简单，而是把复杂度安置在它该在的位置：接口之外的世界保持简单，接口之内允许深邃。',
      '工程思维迁移到读书上同样成立——先建立大纲级的接口，再决定何时深入某一段实现。',
    ],
  },
  'b-poetry': {
    title: '样章 · 月',
    paras: [
      '「月」大概是中文里复用率最高的意象：是时间的刻度、离别的信物，也是游子与故人之间始终通联的那一封无字信。',
      '同一轮月，在不同诗人笔下承担着不同的语法角色——它映照的是写诗人的心事，而非月亮本身。',
    ],
  },
  'b-philosophy': {
    title: '样章 · 哲学始于惊奇',
    paras: [
      '哲学并不始于高深的概念，而始于最朴素的不安：这世界为什么会是这样，而不是别的样子？',
      '两千多年过去，问题没有过时，过时的只是那些声称已经解决了它们的答案。',
    ],
  },
  'b-history': {
    title: '样章 · 万历十五年',
    paras: [
      '公元 1587 年，在中国历史上实在平淡无奇：既无惊天动地的战役，也无力挽狂澜的改革。',
      '然而正是这样的平淡之年，把帝国制度运转的惯性暴露得最为彻底。',
    ],
  },
  'b-duree': {
    title: '样章 · 唤醒记忆的时刻',
    paras: [
      '时间并不是均匀流逝的：有些记忆被日常生活封存，直到某一天被一个气味、一口滋味重新唤醒。',
      '当那一刻到来，童年便不再是过去，而是突然涌进当下的、比当下更真切的此刻。',
    ],
  },
  'b-math': {
    title: '样章 · 让机器听懂文字',
    paras: [
      '让计算机理解一段中文，第一步不是学习语法，而是先把语言变成数字：词语之间的距离、句子的向量，构成了机器的「语感」。',
      '朴素的想法加上足够的规模，往往比精巧的模型更早抵达实用。',
    ],
  },
}

export const seedBooks: Book[] = rawBooks.map((b) => {
  const sample = SAMPLE_CONTENT[b.id]
  if (!sample || b.blocks) return b
  const blocks: Block[] = [
    { id: `${b.id}-h`, type: 'heading', level: 2, text: sample.title },
    ...sample.paras.map(
      (t, i) => ({ id: `${b.id}-p${i}`, type: 'paragraph' as const, text: t }),
    ),
  ]
  const outline: OutlineItem[] = [
    { id: `${b.id}-o`, level: 1, title: sample.title, blockId: `${b.id}-h` },
  ]
  return { ...b, blocks, outline }
})

/* ---------------- 工具函数 ---------------- */

export function formatBytes(bytes?: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function estimateReadingTime(book: Book): number {
  const chars =
    book.blocks?.reduce((n, b) => {
      if (b.type === 'list') return n + b.items.join('').length
      if ('text' in b) return n + b.text.length
      return n
    }, 0) ?? 0
  if (chars === 0) return Math.max(1, Math.round((book.fileSize ?? 300_000) / 60_000))
  return Math.max(1, Math.round(chars / 500))
}

const PALETTE = [
  '#c8503a', '#4a6fb5', '#3f7d6b', '#b08a3e', '#8a5a9e',
  '#a04b3f', '#6b7f8f', '#3e8f8a', '#8f8a7e', '#5d6b8f',
]

/** 从标题生成稳定的封面色 + 单字，供导入书籍使用 */
export function deriveCover(title: string): { color: string; glyph: string } {
  let h = 0
  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) >>> 0
  return {
    color: PALETTE[h % PALETTE.length],
    glyph: (title.trim()[0] ?? '书').toUpperCase(),
  }
}

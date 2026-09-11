import type { WorkbenchDocument } from '@/platform/contracts'
import type { Annotation } from '@/modules/notes'

/* ============================================================
   书案 · 示例内容（统一内容模型）
   三篇自创的示例文本，覆盖论文 / 文章 / 书章三种 kind，
   用于演示插拔式阅读器、大纲、批注与引用。
   ============================================================ */

const now = Date.now()
const day = 86_400_000

export const documents: WorkbenchDocument[] = [
  {
    id: 'doc-paper',
    title: '「一切皆插件」：面向可组合阅读系统的内核设计',
    subtitle: 'A plugin-everything kernel for composable reading systems',
    kind: 'paper',
    authors: ['沈砚之', '陆观澜'],
    source: 'arXiv:2609.10001 · 系统与架构',
    tags: ['插件化', '系统设计', '知识工作'],
    createdAt: now - 2 * day,
    readingTime: 12,
    progress: 0.42,
    cover: { hue: 'oklch(0.5 0.08 250)', glyph: '论', gradient: 'linear-gradient(160deg, oklch(0.45 0.09 250), oklch(0.3 0.05 250))' },
    outline: [
      { id: 'o-p1', level: 1, title: '摘要', blockId: 'p-abs' },
      { id: 'o-p2', level: 1, title: '1. 引言', blockId: 'p-intro' },
      { id: 'o-p3', level: 1, title: '2. 背景：从应用到工作台', blockId: 'p-bg' },
      { id: 'o-p4', level: 1, title: '3. 内核：面板注册与调度', blockId: 'p-kernel' },
      { id: 'o-p5', level: 2, title: '3.1 阅读器作为插槽', blockId: 'p-slot' },
      { id: 'o-p6', level: 2, title: '3.2 智能体接入点', blockId: 'p-agent' },
      { id: 'o-p7', level: 1, title: '4. 结论', blockId: 'p-concl' },
    ],
    references: [
      { id: 'r1', label: '[1]', text: 'Cordis: 一个极简的插件内核。github.com/cordiverse/cordis' },
      { id: 'r2', label: '[2]', text: 'DeepSeek Harness 开发者预览：一切皆插件。deepseek.com/harness' },
      { id: 'r3', label: '[3]', text: 'Adler, M. 如何阅读一本书。商务印书馆.' },
    ],
    blocks: [
      { id: 'p-abs', type: 'heading', level: 1, text: '摘要' },
      {
        id: 'p-abs-q',
        type: 'quote',
        text: '本文提出一种以「面板即插件」为核心的阅读工作台架构：内核仅负责面板的注册、调度与依赖，正文渲染、批注、大纲、引用与智能体等能力均由独立插件提供，可在配置层自由组合。',
        cite: '—— 摘要',
      },
      { id: 'p-intro', type: 'heading', level: 1, text: '1. 引言' },
      {
        id: 'p-intro-1',
        type: 'paragraph',
        text: '阅读工具经历了三代演进：从静态的电子书阅读器，到带高亮与笔记的稍后读应用，再到今天试图把「读」与「写、思、问」连成一体的知识工作台。每一次跃迁，都不是功能数量的堆叠，而是架构范式的转移。',
      },
      {
        id: 'p-intro-2',
        type: 'paragraph',
        text: '当阅读者想要接入一个智能体、换一种正文渲染方式、或新增一块可视化面板时，传统单体应用要求开发者修改源码、重新发布。这违背了知识工作的本质——它是高度个人化、且持续演化的。',
      },
      { id: 'p-bg', type: 'heading', level: 1, text: '2. 背景：从应用到工作台' },
      {
        id: 'p-bg-1',
        type: 'paragraph',
        text: '「应用」预设了一组封闭的能力边界，「工作台」则承诺一个开放的操作面。在软件工程中，这一承诺由插件系统兑现：内核保持极小，能力全部外置，边界由契约而非代码定义。',
      },
      {
        id: 'p-bg-2',
        type: 'list',
        ordered: false,
        items: [
          '内核稳定：注册、调度与依赖，一次实现，长期不变',
          '能力外置：渲染、批注、导航、引用、智能体，皆为插件',
          '配置即组合：不写源码，即可选择、替换或扩展任一能力',
        ],
      },
      { id: 'p-kernel', type: 'heading', level: 1, text: '3. 内核：面板注册与调度' },
      {
        id: 'p-kernel-1',
        type: 'paragraph',
        text: '内核只做三件事：维护一个面板注册表，提供三类插槽（左、右、底），并把运行时状态（当前文档、批注、主题）作为受控上下文注入面板。内核不关心面板内部是什么框架、渲染什么内容。',
      },
      { id: 'p-slot', type: 'heading', level: 2, text: '3.1 阅读器作为插槽' },
      {
        id: 'p-slot-1',
        type: 'paragraph',
        text: '正文渲染器与内容种类解耦：论文、文章、书章各自注册一个阅读器，工作台按当前文档的 kind 动态挂载。同一个文档模型，可以同时存在面向精读的排版视图与面向速览的轮廓视图。',
      },
      { id: 'p-agent', type: 'heading', level: 2, text: '3.2 智能体接入点' },
      {
        id: 'p-agent-1',
        type: 'paragraph',
        text: '工作台为智能体预留一个明确的接入点：Agent 扩展通过一个命令式 mount 契约挂载到指定插槽，并获得一个受限的宿主接口——读取当前文档、捕获选中文本、遍历批注、以及向工作台派发动作。',
      },
      {
        id: 'p-agent-2',
        type: 'paragraph',
        text: '这样的设计意味着，接入 DeepSeek Harness 这类外部智能体运行时，与接入一个本地脚本插件，在契约上是同一件事：都只是「实现 AgentExtension 并注册」。',
      },
      { id: 'p-concl', type: 'heading', level: 1, text: '4. 结论' },
      {
        id: 'p-concl-1',
        type: 'paragraph',
        text: '把「面板即插件」作为阅读系统的第一原则，换来的是内核的长期稳定与能力的自由演化。阅读不再是一个被封装的应用，而是一张可以被读者自己拼装的工作台。',
      },
    ],
  },

  {
    id: 'doc-article',
    title: '阅读的四种深度：从信息到智慧',
    subtitle: '论一种可以练习的阅读方法',
    kind: 'article',
    authors: ['顾辞'],
    source: '《书案》杂志 · 第 12 期',
    tags: ['方法论', '深度阅读', '笔记'],
    createdAt: now - 6 * day,
    readingTime: 6,
    progress: 0.18,
    cover: { hue: 'oklch(0.545 0.158 31)', glyph: '读', gradient: 'linear-gradient(160deg, oklch(0.55 0.16 31), oklch(0.42 0.14 31))' },
    outline: [
      { id: 'o-a1', level: 1, title: '引子', blockId: 'a-lead' },
      { id: 'o-a2', level: 1, title: '第一重 · 信息', blockId: 'a-l1' },
      { id: 'o-a3', level: 1, title: '第二重 · 理解', blockId: 'a-l2' },
      { id: 'o-a4', level: 1, title: '第三重 · 联结', blockId: 'a-l3' },
      { id: 'o-a5', level: 1, title: '第四重 · 创造', blockId: 'a-l4' },
      { id: 'o-a6', level: 1, title: '结语', blockId: 'a-end' },
    ],
    references: [],
    blocks: [
      { id: 'a-lead', type: 'quote', text: '多数人读书，是让字从眼前流过；少数人读书，是让书从自己身上流过。区别不在速度，而在深度。', cite: '—— 顾辞' },
      { id: 'a-intro', type: 'paragraph', text: '我们把阅读分成四重深度，像下潜一样，一重比一重更接近水底的光。每一重都有可练习的动作，也有可辨认的产出。' },
      { id: 'a-l1', type: 'heading', level: 1, text: '第一重 · 信息' },
      { id: 'a-l1-1', type: 'paragraph', text: '第一重是信息：这篇文章说了什么，作者是谁，结论是什么。这一重的产出是「概括」——用自己的话把内容压缩成一句或几句，而不是复述原文。' },
      { id: 'a-l2', type: 'heading', level: 1, text: '第二重 · 理解' },
      { id: 'a-l2-1', type: 'paragraph', text: '第二重是理解：作者为什么这样论证，概念之间如何咬合，哪些地方站得住、哪些地方摇摇欲坠。这一重的产出是「质疑」——提出一个作者没有回答的问题。' },
      { id: 'a-l3', type: 'heading', level: 1, text: '第三重 · 联结' },
      { id: 'a-l3-1', type: 'paragraph', text: '第三重是联结：把眼前这一本，与你读过的另一本、经历过的一件事、正在做的一个项目接起来。孤立的知识记不住，被联结的知识才长在脑子里。' },
      { id: 'a-l3-2', type: 'list', ordered: true, items: ['这本书回应了我先前的哪个疑问？', '它与我的哪段经验相互印证或冲突？', '如果只能带走一个想法，我带走哪个？'] },
      { id: 'a-l4', type: 'heading', level: 1, text: '第四重 · 创造' },
      { id: 'a-l4-1', type: 'paragraph', text: '第四重是创造：阅读的终点不是「知道」，而是「写出来、做出来、讲出来」。一个想法只有被你重新表达过一次，才算真正属于你。' },
      { id: 'a-l4-fig', type: 'figure', caption: '四重深度：信息 → 理解 → 联结 → 创造', hue: 'oklch(0.545 0.158 31)', glyph: '深' },
      { id: 'a-end', type: 'heading', level: 1, text: '结语' },
      { id: 'a-end-1', type: 'paragraph', text: '深度阅读不是天赋，而是可以拆解、可以练习的手艺。工作台的价值，就是让这四重动作各自有处安放：一处划线，一处质疑，一处联结，一处落笔。' },
    ],
  },

  {
    id: 'doc-book',
    title: '《书案札记》',
    subtitle: '第三章 · 圈点与批注',
    kind: 'book',
    authors: ['佚名'],
    source: '书案文库 · 线装本',
    tags: ['札记', '批注', '朱批'],
    createdAt: now - 12 * day,
    readingTime: 18,
    progress: 0.07,
    cover: { hue: 'oklch(0.62 0.13 85)', glyph: '章', gradient: 'linear-gradient(160deg, oklch(0.64 0.13 85), oklch(0.5 0.11 80))' },
    outline: [
      { id: 'o-b1', level: 1, title: '章引', blockId: 'b-lead' },
      { id: 'o-b2', level: 1, title: '一、朱笔点书', blockId: 'b-s1' },
      { id: 'o-b3', level: 1, title: '二、眉批与夹注', blockId: 'b-s2' },
      { id: 'o-b4', level: 1, title: '三、读与写互为表里', blockId: 'b-s3' },
      { id: 'o-b5', level: 1, title: '章末', blockId: 'b-end' },
    ],
    references: [],
    blocks: [
      { id: 'b-lead', type: 'quote', text: '读书不觉已春深，一寸光阴一寸金。不是道人来引笑，周情孔思正追寻。', cite: '—— 王贞白《白鹿洞》' },
      { id: 'b-lead-1', type: 'paragraph', text: '古人读书，重在一个「点」字。书页留白，是为读者留的田地；一笔朱红落下，书便从他人的书，成了自己的书。' },
      { id: 'b-s1', type: 'heading', level: 1, text: '一、朱笔点书' },
      { id: 'b-s1-1', type: 'paragraph', text: '朱笔不是装饰，而是判断。圈者，是认同；点者，是存疑；直线是纲领，波浪是警句。颜色与形状，构成了一套朴素而严密的批注语法。' },
      { id: 'b-s1-2', type: 'paragraph', text: '这套语法的妙处，在于它逼迫读者停一停：落笔之前，必先想清楚这一句究竟值得圈，还是只配得一个点。犹豫本身，就是理解在发生。' },
      { id: 'b-s2', type: 'heading', level: 1, text: '二、眉批与夹注' },
      { id: 'b-s2-1', type: 'paragraph', text: '眉批写在书页上端的天头，是通观一页之后的感想；夹注写在行间，是读到半句时的急就。前者是慢的、整的；后者是快的、碎的。二者相济，方见全貌。' },
      { id: 'b-s3', type: 'heading', level: 1, text: '三、读与写互为表里' },
      { id: 'b-s3-1', type: 'paragraph', text: '有人以为读书只进不出，写作只出不进。实则不然：批注是读里藏着的写，札记是写里藏着的读。一本批满了朱笔的书，本身就是半部著作。' },
      { id: 'b-end', type: 'heading', level: 1, text: '章末' },
      { id: 'b-end-1', type: 'paragraph', text: '这一章谈的是笔墨，落到实处，却是一个朴素的道理：书是用来与读者互相留下的。它留给你文字，你留给它朱批；多年后再翻开，两相都认得出彼此。' },
    ],
  },
]

/* ---------------- 示例批注（让笔记面板首次打开即非空） ---------------- */

export function createSeedAnnotations(docs: WorkbenchDocument[]): Record<string, Annotation[]> {
  const byId = new Map(docs.map((d) => [d.id, d]))
  const paper = byId.get('doc-paper')
  const article = byId.get('doc-article')
  const seeds: Annotation[] = []

  if (paper) {
    seeds.push(
      {
        id: 'seed-1',
        documentId: 'doc-paper',
        blockId: 'p-agent-2',
        quote: '接入 DeepSeek Harness 这类外部智能体运行时，与接入一个本地脚本插件，在契约上是同一件事',
        note: '这是整个架构最想立住的一点：Agent 不是特权，只是众多插件之一。',
        color: 'structural',
        createdAt: now - day,
      },
      {
        id: 'seed-2',
        documentId: 'doc-paper',
        blockId: 'p-bg-1',
        quote: '边界由契约而非代码定义',
        note: '「契约而非代码」——可作为对外讲架构时的一句话概括。',
        color: 'accent',
        createdAt: now - day + 3600_000,
      },
    )
  }

  if (article) {
    seeds.push({
      id: 'seed-3',
      documentId: 'doc-article',
      blockId: 'a-l3-1',
      quote: '孤立的知识记不住，被联结的知识才长在脑子里',
      note: '对应我的卡片盒做法：每张卡片至少要有两个入链。',
      color: 'gold',
      createdAt: now - 4 * day,
    })
  }

  const out: Record<string, Annotation[]> = {}
  for (const doc of docs) out[doc.id] = []
  for (const s of seeds) out[s.documentId].push(s)
  return out
}

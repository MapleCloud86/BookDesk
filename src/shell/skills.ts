/* ============================================================
   内置技能（P0 形态：点击把指令注入对话输入框）
   插件化后由 SkillExtension 注册表提供
   ============================================================ */

export interface BuiltinSkill {
  id: string
  name: string
  desc: string
  prompt: string
}

export const BUILTIN_SKILLS: BuiltinSkill[] = [
  {
    id: 'tag-hygiene',
    name: '标签整理',
    desc: '检查标签情况，给缺少标签的书补上合适的标签',
    prompt: '检查书库标签情况，给缺少标签的书补上合适的标签。',
  },
  {
    id: 'reading-recap',
    name: '阅读复盘',
    desc: '汇总最近的阅读进度与批注，给出下一步建议',
    prompt: '汇总我最近的阅读进度与批注，指出哪些书卡住了，并给出下一步的阅读建议。',
  },
]

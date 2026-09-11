import {
  useActiveQuery,
  useLibraryActions,
  useLibrarySelector,
} from './store'
import {
  FIELD_LIST,
  FIELDS,
  GROUPABLE_FIELDS,
  OP_DEFS,
  fieldLabel,
  opLabel,
  opsFor,
  type FieldKey,
  type FilterOp,
} from './fields'
import type { FilterRule, SortRule } from './query'
import { SMART_CATEGORIES } from './types'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/platform/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '@/platform/ui/popover'
import {
  ArrowDownAZ,
  ArrowUpAZ,
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Filter,
  LayoutGrid,
  ListOrdered,
  Plus,
  Rows3,
  Search,
  Table2,
  Upload,
  X,
} from 'lucide-react'
import { cn } from '@/platform/utils'
import { useRenderProbe } from '@/platform/dev-profiler'

/* ============================================================
   书库工具栏（通用化）
   筛选：任意字段 + 任意运算符 + 多条件（满足全部 / 满足任一）
   排序：任意字段，多关键字按优先级
   分组：任意可分组字段，单选
   ============================================================ */

const VIEWS = [
  { view: 'table' as const, label: '表格', icon: Table2 },
  { view: 'list' as const, label: '列表', icon: Rows3 },
  { view: 'card' as const, label: '卡片', icon: LayoutGrid },
  { view: 'shelf' as const, label: '书架', icon: BookOpen },
]

/** 智能分类 = 一键预设的筛选条件（通用化后不再是特殊分支） */
const PRESETS: Record<string, Omit<FilterRule, 'id'>[]> = {
  all: [],
  recent: [{ field: 'lastOpenedAt', op: 'notEmpty' }],
  unread: [{ field: 'progress', op: 'lte', value: 0 }],
  reading: [
    { field: 'progress', op: 'gt', value: 0 },
    { field: 'progress', op: 'lt', value: 1 },
  ],
  finished: [{ field: 'progress', op: 'gte', value: 1 }],
}

/* ---------------- 取值编辑器（按字段类型 + 运算符形态） ---------------- */

function ValueEditor({ rule }: { rule: FilterRule }) {
  const { dispatch, optionsFor } = useLibraryActions()
  const def = FIELDS[rule.field]
  const shape = OP_DEFS[rule.op]?.value ?? 'one'
  const set = (value: FilterRule['value']) =>
    dispatch({ type: 'update-filter', id: rule.id, patch: { value } })

  if (shape === 'none') return null

  if (shape === 'many') {
    const options = optionsFor(rule.field)
    const picked = (rule.value as string[]) ?? []
    if (options.length === 0) return <span className="text-xs text-muted-foreground">没有可选值</span>
    return (
      <div className="flex max-h-28 flex-wrap gap-1 overflow-auto">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() =>
              set(picked.includes(o.value) ? picked.filter((v) => v !== o.value) : [...picked, o.value])
            }
            className={cn(
              'rounded-full border px-2 py-0.5 text-xs transition-colors',
              picked.includes(o.value)
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            {o.label}
            <span className="ml-1 font-mono text-[10px] opacity-70">{o.count}</span>
          </button>
        ))}
      </div>
    )
  }

  if (shape === 'two') {
    const range = (rule.value as [number | null, number | null]) ?? [null, null]
    const type = def?.kind === 'date' ? 'date' : 'number'
    const toInput = (v: number | null) =>
      v == null ? '' : type === 'date' ? new Date(v).toISOString().slice(0, 10) : String(v)
    const fromInput = (s: string) =>
      s === '' ? null : type === 'date' ? new Date(s).getTime() : Number(s)
    return (
      <div className="flex items-center gap-1.5">
        <Input
          type={type}
          className="h-7 w-32 text-xs"
          value={toInput(range[0])}
          onChange={(e) => set([fromInput(e.target.value), range[1]])}
        />
        <span className="text-xs text-muted-foreground">~</span>
        <Input
          type={type}
          className="h-7 w-32 text-xs"
          value={toInput(range[1])}
          onChange={(e) => set([range[0], fromInput(e.target.value)])}
        />
      </div>
    )
  }

  if (def?.kind === 'enum') {
    const options = optionsFor(rule.field)
    return (
      <Select value={String(rule.value ?? '')} onValueChange={(v) => set(v)}>
        <SelectTrigger className="h-7 w-44 text-xs">
          <SelectValue placeholder="选择…" />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}（{o.count}）
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  if (def?.kind === 'date') {
    const v =
      rule.value == null || rule.value === ''
        ? ''
        : new Date(Number(rule.value)).toISOString().slice(0, 10)
    return (
      <Input
        type="date"
        className="h-7 w-36 text-xs"
        value={v}
        onChange={(e) => set(e.target.value === '' ? undefined : new Date(e.target.value).getTime())}
      />
    )
  }

  if (def?.kind === 'number' || def?.kind === 'progress') {
    return (
      <Input
        type="number"
        className="h-7 w-28 text-xs"
        step={def?.kind === 'progress' ? 0.1 : 1}
        placeholder={def?.hint}
        value={rule.value == null ? '' : String(rule.value)}
        onChange={(e) => set(e.target.value === '' ? undefined : Number(e.target.value))}
      />
    )
  }

  return (
    <Input
      className="h-7 w-44 text-xs"
      placeholder="输入…"
      value={typeof rule.value === 'string' ? rule.value : ''}
      onChange={(e) => set(e.target.value === '' ? undefined : e.target.value)}
    />
  )
}

/* ---------------- 筛选浮层 ---------------- */

function FilterRuleRow({ rule }: { rule: FilterRule }) {
  const { dispatch } = useLibraryActions()
  const ops = opsFor(rule.field)

  return (
    <div data-filter-row={rule.id} className="flex flex-col gap-1.5 rounded-md border border-border p-2">
      <div className="flex items-center gap-1.5">
        <Select
          value={rule.field}
          onValueChange={(v) =>
            dispatch({ type: 'update-filter', id: rule.id, patch: { field: v as FieldKey } })
          }
        >
          <SelectTrigger className="h-7 w-28 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FIELD_LIST.map((f) => (
              <SelectItem key={f.key} value={f.key}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={rule.op}
          onValueChange={(v) =>
            dispatch({ type: 'update-filter', id: rule.id, patch: { op: v as FilterOp } })
          }
        >
          <SelectTrigger className="h-7 w-24 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ops.map((op) => (
              <SelectItem key={op} value={op}>
                {opLabel(op)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          variant="ghost"
          size="icon"
          className="ml-auto size-6 text-muted-foreground hover:text-destructive"
          title="删除条件"
          onClick={() => dispatch({ type: 'remove-filter', id: rule.id })}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      <ValueEditor rule={rule} />
    </div>
  )
}

function FilterPanel() {
  const { dispatch } = useLibraryActions()
  const { activeFilters } = useActiveQuery()
  const filters = useLibrarySelector((s) => s.filters)
  const filterJoin = useLibrarySelector((s) => s.filterJoin)

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">条件关系</span>
        <div className="inline-flex items-center rounded-lg border border-border p-0.5">
          {(['and', 'or'] as const).map((j) => (
            <button
              key={j}
              onClick={() => dispatch({ type: 'set-filter-join', join: j })}
              className={cn(
                'rounded-md px-2 py-0.5 text-xs transition-colors',
                filterJoin === j
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground',
              )}
            >
              {j === 'and' ? '满足全部' : '满足任一'}
            </button>
          ))}
        </div>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          {activeFilters.length} 条生效
        </span>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">快捷筛选</p>
        <div className="flex flex-wrap gap-1.5">
          {SMART_CATEGORIES.map((c) => (
            <Button
              key={c.id}
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              onClick={() =>
                dispatch({
                  type: 'set-filters',
                  filters: (PRESETS[c.id] ?? []).map((p, i) => ({ ...p, id: `preset-${c.id}-${i}` })),
                })
              }
            >
              {c.name}
            </Button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-medium text-muted-foreground">筛选条件</p>
        <div className="flex max-h-72 flex-col gap-2 overflow-auto pr-0.5">
          {filters.length === 0 && (
            <p className="text-xs text-muted-foreground">还没有条件，点下面「添加条件」。</p>
          )}
          {filters.map((r) => (
            <FilterRuleRow key={r.id} rule={r} />
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1 text-xs"
          onClick={() => dispatch({ type: 'add-filter' })}
        >
          <Plus className="size-3.5" />
          添加条件
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          disabled={filters.length === 0}
          onClick={() => dispatch({ type: 'clear-filters' })}
        >
          清空
        </Button>
      </div>
    </div>
  )
}

/* ---------------- 排序浮层 ---------------- */

function SortPanel() {
  const { dispatch } = useLibraryActions()
  const sort = useLibrarySelector((s) => s.sort)

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        多关键字排序：按顺序依次比较，靠前的优先级更高；空值恒排在最后。
      </p>
      <div className="flex flex-col gap-2">
        {sort.length === 0 && (
          <p className="text-xs text-muted-foreground">没有排序条件（按原始顺序）。</p>
        )}
        {sort.map((s: SortRule, i) => (
          <div
            key={`${s.field}-${i}`}
            data-sort-row={i}
            className="flex items-center gap-1.5 rounded-md border border-border p-2"
          >
            <span className="w-4 font-mono text-[10px] text-muted-foreground">{i + 1}</span>
            <Select
              value={s.field}
              onValueChange={(v) =>
                dispatch({ type: 'update-sort', index: i, patch: { field: v as FieldKey } })
              }
            >
              <SelectTrigger className="h-7 w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FIELD_LIST.map((f) => (
                  <SelectItem key={f.key} value={f.key}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() =>
                dispatch({ type: 'update-sort', index: i, patch: { dir: s.dir === 'asc' ? 'desc' : 'asc' } })
              }
            >
              {s.dir === 'asc' ? <ArrowUpAZ className="size-3.5" /> : <ArrowDownAZ className="size-3.5" />}
              {s.dir === 'asc' ? '升序' : '降序'}
            </Button>
            <div className="ml-auto flex items-center gap-0.5">
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                title="上移"
                disabled={i === 0}
                onClick={() => dispatch({ type: 'move-sort', index: i, delta: -1 })}
              >
                <ChevronUp className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                title="下移"
                disabled={i === sort.length - 1}
                onClick={() => dispatch({ type: 'move-sort', index: i, delta: 1 })}
              >
                <ChevronDown className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-muted-foreground hover:text-destructive"
                title="移除"
                onClick={() => dispatch({ type: 'remove-sort', index: i })}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <Button
        size="sm"
        variant="outline"
        className="h-7 gap-1 text-xs"
        onClick={() => dispatch({ type: 'add-sort' })}
      >
        <Plus className="size-3.5" />
        添加排序字段
      </Button>
    </div>
  )
}

/* ---------------- 工具栏 ---------------- */

export function Toolbar() {
  useRenderProbe('toolbar')
  const { dispatch } = useLibraryActions()
  const { activeFilters, activeSort } = useActiveQuery()
  const search = useLibrarySelector((s) => s.search)
  const filterJoin = useLibrarySelector((s) => s.filterJoin)
  const groupBy = useLibrarySelector((s) => s.groupBy)
  const view = useLibrarySelector((s) => s.view)

  const sortText = activeSort.length === 0 ? '排序' : activeSort.map((s) => s.text).join(' · ')

  return (
    <div className="flex flex-col border-b border-border bg-background">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 w-52 pl-8 focus-visible:ring-1 sm:w-60"
            placeholder="搜索书名 / 作者 / 出版社 / 标签…"
            value={search}
            onChange={(e) => dispatch({ type: 'set-search', q: e.target.value })}
          />
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5">
              <Filter className="size-3.5" />
              筛选
              {activeFilters.length > 0 && (
                <span className="ml-0.5 grid size-4 place-items-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                  {activeFilters.length}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[430px]" align="start">
            <FilterPanel />
          </PopoverContent>
        </Popover>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              aria-label="排序"
              title="排序（支持多关键字）"
              className={cn('h-8 max-w-[240px] gap-1.5 px-2.5', activeSort.length > 0 && 'text-foreground')}
            >
              <ArrowUpDown className="size-3.5 shrink-0" />
              <span className="truncate">{sortText}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[430px]" align="start">
            <SortPanel />
          </PopoverContent>
        </Popover>

        <Select
          value={groupBy}
          onValueChange={(v) => dispatch({ type: 'set-group', group: v as FieldKey | 'none' })}
        >
          <SelectTrigger className="h-8 w-[136px]" aria-label="分组">
            <SelectValue placeholder="分组" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">不分组</SelectItem>
            {GROUPABLE_FIELDS.map((k) => (
              <SelectItem key={k} value={k}>
                按{fieldLabel(k)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="ml-auto flex items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-border p-0.5">
            {VIEWS.map((v) => {
              const Icon = v.icon
              return (
                <button
                  key={v.view}
                  title={v.label}
                  onClick={() => dispatch({ type: 'set-view', view: v.view })}
                  className={cn(
                    'grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground',
                    view === v.view && 'bg-background text-foreground shadow-sm',
                  )}
                >
                  <Icon className="size-4" />
                </button>
              )
            })}
          </div>

          <Button
            size="sm"
            className="h-8 gap-1.5 px-3"
            onClick={() => dispatch({ type: 'toggle-import', open: true })}
          >
            <Upload className="size-4" />
            导入
          </Button>
        </div>
      </div>

      {/* 活动条件条：一眼看到当前查询，点 × 即移除 */}
      {(activeFilters.length > 0 || activeSort.length > 1) && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-1.5">
          <ListOrdered className="size-3.5 shrink-0 text-muted-foreground" />
          {activeFilters.map((f, i) => (
            <span key={f.id} className="inline-flex items-center gap-1">
              {i > 0 && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  {filterJoin === 'and' ? '且' : '或'}
                </span>
              )}
              <button
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                title="移除该条件"
                onClick={() => dispatch({ type: 'remove-filter', id: f.id })}
              >
                {f.text}
                <X className="size-3" />
              </button>
            </span>
          ))}
          {activeSort.length > 1 && (
            <span className="ml-1 font-mono text-[10px] text-muted-foreground">
              排序 {activeSort.map((s) => s.text).join(' → ')}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-6 px-2 text-[11px] text-muted-foreground"
            onClick={() => {
              dispatch({ type: 'clear-filters' })
              dispatch({ type: 'set-sort', sort: [{ field: 'addedAt', dir: 'desc' }] })
            }}
          >
            清除全部
          </Button>
        </div>
      )}
    </div>
  )
}

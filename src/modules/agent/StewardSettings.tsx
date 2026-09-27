import { accessFetch, isWeb } from '@/platform/access'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'
import { Input } from '@/platform/ui/input'
import { bridgeUrl, checkDshHealth } from './drivers'
import { loadTrust, saveTrust, type TrustConfig } from './trust'
import { TOOLS } from './tools'
import type { ActionScope } from './types'

/* ============================================================
   华安 · 独立 DSH 运行时设置（表单可在设置页内嵌，也可用弹窗）
   ============================================================ */

interface ConfigView {
  home: string
  model: string
  keySet: boolean
  hint: string
}

export function StewardSettingsForm({ onChanged }: { onChanged?: () => void }) {
  const [home, setHome] = useState('')
  const [model, setModel] = useState('deepseek-v4-flash')
  const [key, setKey] = useState('')
  const [keySet, setKeySet] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = async () => {
    try {
      const r = await accessFetch(`${bridgeUrl()}/config`)
      const d = (await r.json()) as ConfigView
      if (d.home) setHome(d.home)
      setModel(d.model || 'deepseek-v4-flash')
      setKeySet(!!d.keySet)
      setMsg(d.hint ?? '')
    } catch (e) {
      setMsg(`无法连接本地桥：${String(e)}`)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = async () => {
    setBusy(true)
    setMsg('')
    try {
      const r = await accessFetch(`${bridgeUrl()}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          home: home.trim() || undefined,
          model: model.trim(),
          ...(key.trim() ? { apiKey: key.trim() } : {}),
        }),
      })
      const d = await r.json()
      if (!d.ok) throw new Error(`桥返回 ${r.status}`)
      setKeySet(!!d.keySet)
      setKey('')
      const h = await checkDshHealth()
      setMsg(
        h.ok
          ? `✓ 已保存${isWeb() ? "到服务端" : "到独立运行目录"}，连接成功（模型 ${d.model}）`
          : '已保存，但桥还连不上——请确认桥已用该目录重启（npm run agent）',
      )
      if (h.ok) toast.success('DeepSeek Harness 独立运行已就绪')
      onChanged?.()
    } catch (e) {
      setMsg(`保存失败：${String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {!isWeb() && <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">DSH 运行目录（独立）</p>
        <Input
          value={home}
          onChange={(e) => setHome(e.target.value)}
          placeholder="例如 ./agent/dsh-home（留空用桥默认目录）"
        />
        <p className="mt-1 text-[11px] text-muted-foreground">
          留空时使用桥默认：<span className="font-mono">./agent/dsh-home</span>
        </p>
      </div>}
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">模型</p>
        <Input value={model} onChange={(e) => setModel(e.target.value)} />
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">
          独立 API Key {keySet && <span className="text-emerald-600">（已配置）</span>}
        </p>
        <Input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={keySet ? '输入新 Key 可覆盖…' : '粘贴你的 DeepSeek API Key…'}
          autoComplete="off"
        />
        <p className="mt-1 text-[11px] text-muted-foreground">
          Key 仅写入桥的独立运行目录（_shuan.json，0600），不存储在浏览器，也不回传。
        </p>
      </div>
      {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
      <div className="flex gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => void load()}>
          读取当前配置
        </Button>
        <Button disabled={busy} onClick={() => void save()}>
          {busy ? '保存并连接…' : '保存并连接'}
        </Button>
      </div>
    </div>
  )
}

/* ---------------- 信任档（写权限） ---------------- */

export function TrustSettings({ onChanged }: { onChanged?: () => void }) {
  const [cfg, setCfg] = useState<TrustConfig>(() => loadTrust())

  const update = (patch: Partial<TrustConfig>) => {
    const next = { ...cfg, ...patch }
    setCfg(next)
    saveTrust(next)
    onChanged?.()
  }

  const toggleScope = (scope: ActionScope) => {
    const has = cfg.autoScopes.includes(scope)
    update({ autoScopes: has ? cfg.autoScopes.filter((s) => s !== scope) : [...cfg.autoScopes, scope] })
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">权限档</p>
        <div className="inline-flex items-center rounded-lg border border-border p-0.5">
          {(['auto', 'confirm'] as const).map((m) => (
            <button
              key={m}
              onClick={() => update({ mode: m })}
              className={
                'rounded-md px-3 py-1 text-xs transition-colors ' +
                (cfg.mode === m ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')
              }
            >
              {m === 'auto' ? '自动应用' : '逐条确认'}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {cfg.mode === 'auto'
            ? '华安的动作直接生效，并给出「撤销这一批」；删除类与界面跳转类仍需你确认。'
            : '默认档：华安只在给出建议后等你点「应用」；删除类与界面跳转类始终需要确认。'}
        </p>
      </div>

      {cfg.mode === 'auto' && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">自动应用的范围</p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['read', '只读动作（打开书 / 执行筛选）'],
                ['write', '写动作（主题·计划·标签·分类·评分·收藏·进度·批注）'],
                ['destructive', '删除类（不推荐：仍会二次确认）'],
              ] as [ActionScope, string][]
            ).map(([scope, label]) => (
              <button
                key={scope}
                onClick={() => toggleScope(scope)}
                className={
                  'rounded-full border px-2.5 py-1 text-xs transition-colors ' +
                  (cfg.autoScopes.includes(scope)
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground')
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">
          单轮最多自动应用：{cfg.maxAutoPerTurn} 项
        </p>
        <input
          type="range"
          min={1}
          max={24}
          value={cfg.maxAutoPerTurn}
          onChange={(e) => update({ maxAutoPerTurn: Number(e.target.value) })}
          className="w-full"
        />
      </div>

      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">华安可用的只读工具（{TOOLS.length}）</p>
        <div className="flex flex-wrap gap-1.5">
          {TOOLS.map((t) => (
            <span
              key={t.name}
              title={t.description}
              className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {t.name}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

export function StewardSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[86vh] max-w-lg overflow-auto">
        <DialogHeader>
          <DialogTitle>华安设置</DialogTitle>
          <DialogDescription>
            运行时：独立运行一套 DeepSeek Harness（单独目录 + 自己的 API Key）。权限：默认逐条确认（可切到自动应用），删除类需确认。
          </DialogDescription>
        </DialogHeader>
        <TrustSettings />
        <div className="border-t border-border pt-3">
          <StewardSettingsForm />
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>完成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

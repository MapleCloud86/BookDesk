import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, UploadCloud, XCircle } from 'lucide-react'
import { useLibraryActions, useLibrarySelector } from './store'
import { createBookFromFile } from './importers'
import type { Book } from './types'
import { FORMAT_ACCEPT } from './types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'
import { Button } from '@/platform/ui/button'
import { cn } from '@/platform/utils'
import { useRenderProbe } from '@/platform/dev-profiler'
import s from './ImportDialog.module.css'

/* ============================================================
   导入对话框（shadcn Dialog）· 拖拽 / 选择 epub、pdf
   ============================================================ */

interface Result {
  name: string
  status: 'waiting' | 'importing' | 'done' | 'error'
  page?: number
  total?: number
  warning?: string
  error?: string
}

export function ImportDialog() {
  useRenderProbe('importDialog')
  const { dispatch } = useLibraryActions()
  const importOpen = useLibrarySelector((s) => s.importOpen)
  const [results, setResults] = useState<Result[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const importing = useRef(false)

  const close = () => dispatch({ type: 'toggle-import', open: false })

  const handleFiles = async (files: FileList | File[]) => {
    if (importing.current) return
    const list = Array.from(files).filter((f) => /\.(epub|pdf)$/i.test(f.name))
    if (list.length === 0) {
      toast.error('不支持的格式', { description: '请选择 EPUB 或 PDF 文件' })
      return
    }
    importing.current = true
    setBusy(true)
    setResults(list.map((f) => ({ name: f.name, status: 'waiting' as const })))
    const added: Book[] = []
    let failed = 0

    // PDF 准备包含页面绘制，批量导入依次处理，避免同时保留多份渲染画布。
    for (const [i, f] of list.entries()) {
      setResults((rs) => rs.map((r, j) => j === i ? { ...r, status: 'importing' } : r))
      try {
        const book = await createBookFromFile(f, {
          onProgress: (page, total) => setResults((rs) => rs.map((r, j) => j === i ? { ...r, page, total } : r)),
          onWarning: (warning) => setResults((rs) => rs.map((r, j) => j === i ? { ...r, warning } : r)),
        })
        added.push(book)
        setResults((rs) => rs.map((r, j) => j === i ? { ...r, status: 'done' } : r))
      } catch (err) {
        failed += 1
        setResults((rs) => rs.map((r, j) => j === i ? { ...r, status: 'error', error: String(err) } : r))
      }
    }

    if (added.length > 0) {
      dispatch({ type: 'add-books', books: added })
      dispatch({ type: 'select', id: added[added.length - 1].id })
      toast.success(`成功导入 ${added.length} 本书`)
    }
    if (failed > 0) toast.error(`${failed} 本导入失败`, { description: '详情见下方列表' })
    importing.current = false
    setBusy(false)
  }

  return (
    <Dialog open={importOpen} onOpenChange={(o) => !busy && dispatch({ type: 'toggle-import', open: o })}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>导入书籍</DialogTitle>
          <DialogDescription>支持 EPUB / PDF，可拖拽多个文件。</DialogDescription>
        </DialogHeader>

        <div
          role="button"
          tabIndex={0}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-input px-6 py-10 text-center transition-colors',
            dragging ? 'border-primary bg-accent' : 'hover:border-primary/70 hover:bg-accent/40',
          )}
          onClick={() => { if (!busy) inputRef.current?.click() }}
          onKeyDown={(e) => { if (!busy && e.key === 'Enter') inputRef.current?.click() }}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            void handleFiles(e.dataTransfer.files)
          }}
        >
          {busy ? (
            <span className={s.pending} aria-hidden="true" />
          ) : (
            <UploadCloud className="h-8 w-8 text-muted-foreground" />
          )}
          <p className="text-sm font-medium">{busy ? '正在准备书籍…' : '拖拽文件到这里，或点击选择'}</p>
          <p className="text-xs text-muted-foreground">EPUB / PDF · 可多选</p>
          <input
            ref={inputRef}
            type="file"
            accept={FORMAT_ACCEPT}
            multiple
            disabled={busy}
            hidden
            onChange={(e) => {
              if (e.target.files) void handleFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </div>

        {results.length > 0 && (
          <div className="flex max-h-48 flex-col gap-1 overflow-auto">
            {results.map((r, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 rounded-md bg-muted/60 px-3 py-2 text-sm"
              >
                <div className={s.result}>
                  <span className={s.name}>{r.name}</span>
                  {r.status === 'importing' && <span className={s.progress} role="status">{r.total ? `准备阅读版 ${r.page} / ${r.total} 页` : '正在准备…'}</span>}
                  {r.status === 'waiting' && <span className={s.progress}>等待导入</span>}
                  {r.warning && <span className={s.warning} role="status">{r.warning}</span>}
                </div>
                {r.status === 'importing' && (
                  <span className={s.pending} aria-hidden="true" />
                )}
                {r.status === 'done' && <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />}
                {r.status === 'error' && (
                  <span className="flex shrink-0 items-center gap-1 text-xs text-destructive">
                    <XCircle className="h-4 w-4" />
                    {r.error ?? '失败'}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="secondary" onClick={close} disabled={busy}>
            关闭
          </Button>
          <Button onClick={close} disabled={busy}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

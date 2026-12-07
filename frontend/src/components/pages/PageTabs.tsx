import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { useStore } from '@/store'
import type { CanvasPage } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

export default function PageTabs() {
  const pages = useStore((s) => s.pages)
  const activePageId = useStore((s) => s.activePageId)
  const jobs = useStore((s) => s.jobs)
  const completedPageIds = useStore((s) => s.completedPageIds)
  const switchPage = useStore((s) => s.switchPage)
  const createPage = useStore((s) => s.createPage)
  const renamePage = useStore((s) => s.renamePage)
  const deletePage = useStore((s) => s.deletePage)
  const [renaming, setRenaming] = useState<CanvasPage | null>(null)
  const [closing, setClosing] = useState<CanvasPage | null>(null)
  const [name, setName] = useState('')
  const runningPages = new Set(Object.values(jobs).filter((job) => job.status === 'queued' || job.status === 'running').map((job) => job.page_id))

  const close = (page: CanvasPage) => {
    if (pages.length === 1 || runningPages.has(page.id)) return
    if (page.item_count > 0) setClosing(page)
    else deletePage(page.id).catch(() => {})
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2">
      {pages.map((page) => {
        const active = page.id === activePageId
        const running = runningPages.has(page.id)
        const completed = completedPageIds.includes(page.id) && !active
        return (
          <div
            key={page.id}
            className={`group flex h-8 shrink-0 items-center rounded-md border text-xs ${active ? 'border-border bg-card text-foreground' : 'border-transparent text-dim hover:bg-panel2 hover:text-muted-foreground'}`}
          >
            <button
              className="flex h-full cursor-pointer items-center gap-1.5 px-2.5"
              title={`${page.name} · 双击重命名`}
              onClick={() => switchPage(page.id)}
              onDoubleClick={() => {
                setRenaming(page)
                setName(page.name)
              }}
            >
              <span className="max-w-32 truncate">{page.name}</span>
              {running && <span title="页面有生成任务" className="size-1.5 rounded-full bg-orange" />}
              {!running && completed && <span title="页面任务已完成" className="size-1.5 rounded-full bg-primary" />}
            </button>
            <button
              title={pages.length === 1 ? '最后一个页面不能关闭' : running ? '生成完成后再关闭' : '关闭页面'}
              disabled={pages.length === 1 || running}
              className="mr-1 cursor-pointer rounded p-0.5 text-dim hover:bg-panel hover:text-foreground disabled:cursor-default disabled:opacity-0"
              onClick={() => close(page)}
            >
              <X className="size-3" />
            </button>
          </div>
        )
      })}
      <button title="新增页面" onClick={createPage} className="ml-1 cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-card hover:text-primary"><Plus className="size-4" /></button>

      <Dialog open={!!renaming} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogTitle>重命名页面</DialogTitle>
          <DialogDescription>页面名称可以重复，标签顺序保持不变。</DialogDescription>
          <Input value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && renaming) {
              renamePage(renaming.id, name)
              setRenaming(null)
            }
          }} />
          <Button onClick={() => {
            if (renaming) renamePage(renaming.id, name)
            setRenaming(null)
          }}>保存</Button>
        </DialogContent>
      </Dialog>

      <Dialog open={!!closing} onOpenChange={(open) => !open && setClosing(null)}>
        <DialogContent>
          <DialogTitle>关闭有内容的页面？</DialogTitle>
          <DialogDescription>将删除「{closing?.name}」中的画布元素。项目对话、其他页面和参考素材会保留，此操作无法撤销。</DialogDescription>
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setClosing(null)}>取消</Button>
            <Button variant="destructive" className="flex-1" onClick={() => {
              if (closing) deletePage(closing.id).catch(() => {})
              setClosing(null)
            }}>关闭页面</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

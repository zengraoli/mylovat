import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ImagePlus, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { api } from '@/api'
import type { Project } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useProjects } from './ProjectsContext'

export function NewProjectCard() {
  const { creating, createBlank } = useProjects()
  return (
    <button data-testid="new-project-card" disabled={creating} onClick={() => void createBlank()} className="group min-w-0 cursor-pointer overflow-hidden rounded-xl border border-dashed border-border bg-panel text-left hover:border-primary/60 disabled:opacity-50">
      <span className="flex aspect-[16/9] items-center justify-center bg-panel2"><span className="flex size-12 items-center justify-center rounded-full bg-card text-primary transition-colors group-hover:bg-accent"><Plus className="size-5" /></span></span>
      <span className="block px-4 py-3"><span className="block text-sm font-medium">{creating ? '创建中…' : '新建项目'}</span><span className="mt-1 block text-xs text-dim">创建并打开空白画布</span></span>
    </button>
  )
}

export default function ProjectCard({ project }: { project: Project }) {
  const navigate = useNavigate()
  const { refresh } = useProjects()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState(project.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const rename = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.renameProject(project.id, name)
      await refresh()
      setRenaming(false)
    } catch (error: any) {
      setError(error?.message || '重命名失败')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.deleteProject(project.id)
      await refresh()
      setDeleting(false)
    } catch (error: any) {
      setError(error?.message || '删除失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <article
        role="link"
        tabIndex={0}
        aria-label={`打开项目 ${project.name}`}
        className="group min-w-0 cursor-pointer overflow-hidden rounded-xl border border-border bg-panel hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => navigate(`/project/${project.id}`)}
        onKeyDown={(event) => { if (event.key === 'Enter') navigate(`/project/${project.id}`) }}
      >
        <div className="flex aspect-[16/9] items-center justify-center overflow-hidden bg-panel2">
          {project.thumbnail_url ? <img src={project.thumbnail_url} alt={`${project.name}的第一张画布图片`} className="size-full object-cover" loading="lazy" /> : <ImagePlus className="size-9 text-dim" />}
        </div>
        <div className="flex items-center gap-2 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{project.name}</p>
            <p className="mt-1 truncate text-xs text-dim">{project.page_count || 1} 个页面 · 更新于 {new Date(project.updated_at).toLocaleString('zh-CN')}</p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button aria-label={`项目操作 ${project.name}`} title="项目操作" onClick={(event) => event.stopPropagation()} className="shrink-0 cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card hover:text-foreground"><MoreHorizontal className="size-4" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
              <DropdownMenuItem onSelect={() => { setName(project.name); setRenaming(true) }}><Pencil />重命名</DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(true)}><Trash2 />删除项目</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </article>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogTitle>重命名项目</DialogTitle>
          <DialogDescription>给项目起一个新名字。</DialogDescription>
          <Input aria-label="项目名称" className="mt-3" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void rename() }} />
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          <Button className="mt-4 w-full" disabled={busy} onClick={() => void rename()}>{busy ? '保存中…' : '保存'}</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogTitle>删除项目</DialogTitle>
          <DialogDescription>将删除「{project.name}」的画布、对话和所有图片，无法恢复。</DialogDescription>
          {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => setDeleting(false)}>取消</Button>
            <Button variant="destructive" className="flex-1" disabled={busy} onClick={() => void remove()}>{busy ? '删除中…' : '删除'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FolderOpen, ImagePlus, MoreHorizontal, Pencil, Send, Trash2 } from 'lucide-react'
import { api } from '@/api'
import type { Project } from '@/types'
import Logo from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([])
  const [prompt, setPrompt] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [renaming, setRenaming] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState<Project | null>(null)
  const [newName, setNewName] = useState('')
  const navigate = useNavigate()

  const refresh = () => api.listProjects().then(setProjects).catch((e) => setError(e.message))
  useEffect(() => {
    refresh()
  }, [])

  const create = async () => {
    if (!prompt.trim() || loading) return
    setLoading(true)
    setError('')
    try {
      const project = await api.createProject('未命名项目')
      navigate(`/project/${project.id}`, { state: { initialPrompt: prompt.trim() } })
    } catch (e: any) {
      setError(e.message)
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col px-8 py-6">
      <header className="flex items-center justify-between">
        <Logo />
        <span className="text-xs text-dim">本地单人版 · v0.2</span>
      </header>

      <div className="mt-16">
        <h1 className="text-3xl font-bold">今天想设计什么？</h1>
        <p className="mt-2 text-sm text-muted-foreground">说一句需求，设计 Agent 帮你出图、改图。</p>
        <div className="mt-6 flex items-center gap-2 rounded-xl border border-border bg-panel p-3">
          <Input
            className="h-10 border-0 bg-transparent text-base focus-visible:ring-0"
            placeholder="例如：帮我设计一张咖啡店开业海报，深色风格"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && create()}
          />
          <Button size="lg" onClick={create} disabled={!prompt.trim() || loading}>
            <Send /> 创建项目
          </Button>
        </div>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>

      <div className="mt-12 flex-1 overflow-y-auto pb-8">
        <h2 className="mb-4 text-sm font-medium text-muted-foreground">最近项目</h2>
        {projects.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border py-16 text-muted-foreground">
            <FolderOpen className="size-8" />
            <p className="text-sm">还没有项目。在上方输入一句需求，创建第一个项目。</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => (
              <div
                key={p.id}
                className="group cursor-pointer rounded-xl border border-border bg-panel transition-colors hover:border-[#40513C]"
                onClick={() => navigate(`/project/${p.id}`)}
              >
                <div className="flex h-32 items-center justify-center overflow-hidden rounded-t-xl bg-panel2">
                  {p.thumbnail_url ? (
                    <img
                      src={p.thumbnail_url}
                      alt={`${p.name}的第一张画布图片`}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      loading="lazy"
                    />
                  ) : (
                    <ImagePlus className="size-8 text-dim" />
                  )}
                </div>
                <div className="flex items-center justify-between px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="mt-0.5 text-xs text-dim">{p.page_count || 1} 个页面 · {new Date(p.updated_at).toLocaleString('zh-CN')}</p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-card hover:text-foreground"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent onClick={(e) => e.stopPropagation()}>
                      <DropdownMenuItem
                        onClick={() => {
                          setRenaming(p)
                          setNewName(p.name)
                        }}
                      >
                        <Pencil className="size-4" /> 重命名
                      </DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(p)}>
                        <Trash2 className="size-4" /> 删除
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Dialog open={!!renaming} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogTitle>重命名项目</DialogTitle>
          <DialogDescription>给项目起一个新名字。</DialogDescription>
          <Input className="mt-3" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && renaming && api.renameProject(renaming.id, newName).then(() => { setRenaming(null); refresh() })} />
          <Button
            className="mt-4 w-full"
            onClick={async () => {
              if (!renaming) return
              await api.renameProject(renaming.id, newName)
              setRenaming(null)
              refresh()
            }}
          >
            保存
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogTitle>删除项目</DialogTitle>
          <DialogDescription>将删除「{deleting?.name}」的画布、对话和所有图片，无法恢复。</DialogDescription>
          <div className="mt-4 flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              className="flex-1"
              onClick={async () => {
                if (!deleting) return
                await api.deleteProject(deleting.id)
                setDeleting(null)
                refresh()
              }}
            >
              删除
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowUp, FolderOpen, Sparkles } from 'lucide-react'
import { api } from '@/api'
import ProjectCard from '@/components/projects/ProjectCard'
import { useProjects } from '@/components/projects/ProjectsContext'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export default function HomePage() {
  const { projects, creating, error, refresh } = useProjects()
  const [prompt, setPrompt] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [localError, setLocalError] = useState('')
  const submittingRef = useRef(false)
  const navigate = useNavigate()

  const create = async () => {
    const value = prompt.trim()
    if (!value || submittingRef.current || creating) return
    submittingRef.current = true
    setSubmitting(true)
    setLocalError('')
    try {
      const project = await api.createProject('未命名项目')
      navigate(`/project/${project.id}`, { state: { initialPrompt: value } })
    } catch (error: any) {
      setLocalError(error?.message || '项目创建失败')
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-5 py-7 sm:px-8 lg:px-12">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">首页</h1>
        <span className="rounded-full border border-border bg-panel px-3 py-1 text-xs text-dim">mylovart v0.5</span>
      </header>
      <section className="mt-12 max-w-5xl">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">今天想设计什么？</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">保留首句需求创建项目，自动命名并发送给 Agent。</p>
        <div className="mt-7 rounded-2xl border border-border bg-panel p-4">
          <div className="flex items-end gap-3">
            <Input
              aria-label="首句设计需求"
              className="h-12 min-w-0 border-0 bg-transparent px-1 text-base focus-visible:ring-0"
              placeholder="例如：帮我设计一组咖啡店开业海报，暖色纸张质感"
              value={prompt}
              disabled={submitting}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void create() }}
            />
            <Button size="lg" className="shrink-0" disabled={!prompt.trim() || submitting || creating} onClick={() => void create()}>
              创建项目 <ArrowUp />
            </Button>
          </div>
          <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-xs text-primary"><Sparkles className="size-3.5" />Agent</span>
        </div>
        {(localError || error) && <p role="alert" className="mt-3 text-sm text-destructive">{localError || error}</p>}
      </section>
      <section className="mt-12 pb-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-medium">最近项目</h2>
          <Link to="/projects" className="text-sm text-primary hover:underline">查看全部</Link>
        </div>
        {projects.length ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {projects.slice(0, 3).map((project) => <ProjectCard key={project.id} project={project} />)}
          </div>
        ) : (
          <button onClick={() => document.querySelector<HTMLInputElement>('[aria-label="首句设计需求"]')?.focus()} className="flex w-full cursor-pointer flex-col items-center gap-3 rounded-xl border border-dashed border-border py-14 text-muted-foreground hover:bg-panel">
            <FolderOpen className="size-8 text-dim" /><span className="text-sm">还没有项目，从一句需求开始。</span>
          </button>
        )}
        {error && <Button variant="ghost" className="mt-3" onClick={() => void refresh()}>重新加载</Button>}
      </section>
    </div>
  )
}

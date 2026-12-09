import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowUp, FolderOpen, Loader2, Plus, Sparkles, X } from 'lucide-react'
import { api } from '@/api'
import ProjectCard from '@/components/projects/ProjectCard'
import { useProjects } from '@/components/projects/ProjectsContext'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Project } from '@/types'

interface PendingHomeReference {
  id: string
  file: File
  previewUrl: string
  uploadedAssetId?: string
}

const MAX_HOME_REFERENCES = 8
const MAX_HOME_REFERENCE_BYTES = 30 * 1024 * 1024

export default function HomePage() {
  const { projects, creating, error, refresh } = useProjects()
  const [prompt, setPrompt] = useState('')
  const [references, setReferences] = useState<PendingHomeReference[]>([])
  const [createdProject, setCreatedProject] = useState<Project | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [localError, setLocalError] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const submittingRef = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const referencesRef = useRef<PendingHomeReference[]>([])
  const navigate = useNavigate()
  referencesRef.current = references

  useEffect(() => () => {
    referencesRef.current.forEach((reference) => URL.revokeObjectURL(reference.previewUrl))
  }, [])

  const addFiles = (files: File[]) => {
    const current = referencesRef.current
    const keys = new Set(current.map((reference) => `${reference.file.name}:${reference.file.size}:${reference.file.lastModified}`))
    const remaining = Math.max(0, MAX_HOME_REFERENCES - current.length)
    let rejected = 0
    let oversized = 0
    let duplicates = 0
    const added: PendingHomeReference[] = []
    for (const file of files) {
      if (!file.type.startsWith('image/')) { rejected += 1; continue }
      if (file.size > MAX_HOME_REFERENCE_BYTES) { oversized += 1; continue }
      const key = `${file.name}:${file.size}:${file.lastModified}`
      if (keys.has(key)) { duplicates += 1; continue }
      if (added.length >= remaining) break
      keys.add(key)
      added.push({ id: globalThis.crypto?.randomUUID?.() || `home-ref-${Date.now()}-${added.length}`, file, previewUrl: URL.createObjectURL(file) })
    }
    if (added.length) setReferences([...current, ...added])
    const notices = []
    if (rejected) notices.push('非图片文件已忽略')
    if (oversized) notices.push('超过 30MB 的图片已忽略')
    if (duplicates) notices.push('重复图片已忽略')
    if (files.length > added.length && current.length + added.length >= MAX_HOME_REFERENCES) notices.push('最多添加 8 张参考图')
    setLocalError(notices.join('；'))
  }

  const removeReference = (id: string) => {
    const target = referencesRef.current.find((reference) => reference.id === id)
    if (target) URL.revokeObjectURL(target.previewUrl)
    setReferences(referencesRef.current.filter((reference) => reference.id !== id))
  }

  const create = async () => {
    const value = prompt.trim()
    if (!value || submittingRef.current || creating) return
    submittingRef.current = true
    setSubmitting(true)
    setLocalError('')
    let working = referencesRef.current
    let project: Project | null = createdProject
    try {
      project = project || await api.createProject('未命名项目')
      if (!createdProject) setCreatedProject(project)
      const missing = working.filter((reference) => !reference.uploadedAssetId)
      if (missing.length) {
        try {
          const response = await api.uploadFiles(project.id, missing.map((reference) => reference.file), project.active_page_id)
          const uploaded = new Map(missing.map((reference, index) => [reference.id, response.items[index]?.asset_id]))
          working = working.map((reference) => ({ ...reference, uploadedAssetId: reference.uploadedAssetId || uploaded.get(reference.id) || undefined }))
        } catch (error: any) {
          const failedIndex = typeof error.failedIndex === 'number' ? error.failedIndex : 0
          const uploaded = new Map(missing.slice(0, failedIndex).map((reference, index) => [reference.id, error.items?.[index]?.asset_id]))
          working = working.map((reference) => ({ ...reference, uploadedAssetId: reference.uploadedAssetId || uploaded.get(reference.id) || undefined }))
          setReferences(working)
          throw error
        }
      }
      setReferences(working)
      const initialRefIds = working.map((reference) => reference.uploadedAssetId).filter((id): id is string => Boolean(id))
      if (initialRefIds.length !== working.length) throw new Error('部分参考图尚未上传成功')
      navigate(`/project/${project.id}`, { state: { initialPrompt: value, initialRefIds, autoSend: true } })
    } catch (error: any) {
      setLocalError(`${project ? '项目已创建，首句需求尚未发送：' : ''}${error?.message || '项目创建失败'}`)
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-5 py-7 sm:px-8 lg:px-12">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">首页</h1>
        <span className="rounded-full border border-border bg-panel px-3 py-1 text-xs text-dim">mylovart v0.6</span>
      </header>
      <section className="mt-12 max-w-5xl">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">今天想设计什么？</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">写下首句需求，也可添加本地参考图；创建项目前不会上传。</p>
        <div
          data-testid="home-reference-dropzone"
          data-dragging={dragActive ? 'true' : 'false'}
          className={`mt-7 rounded-2xl border bg-panel p-4 ${dragActive ? 'border-primary ring-2 ring-primary/20' : 'border-border'}`}
          onDragOver={(event) => { event.preventDefault(); setDragActive(true) }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => { event.preventDefault(); setDragActive(false); addFiles(Array.from(event.dataTransfer.files)) }}
        >
          {references.length > 0 && <div className="mb-3 flex flex-wrap gap-2">
            {references.map((reference) => <div key={reference.id} className="group relative">
              <img src={reference.previewUrl} alt={reference.file.name} className="size-16 rounded-lg border border-border object-cover" />
              <button aria-label={`移除参考图 ${reference.file.name}`} disabled={submitting} className="absolute -right-1.5 -top-1.5 rounded-full border border-border bg-popover p-1 text-muted-foreground hover:text-foreground" onClick={() => removeReference(reference.id)}><X className="size-3" /></button>
            </div>)}
          </div>}
          <div className="flex items-end gap-2">
            <button title="添加参考图" aria-label="添加参考图" disabled={submitting} className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground" onClick={() => fileRef.current?.click()}><Plus className="size-5" /></button>
            <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { addFiles(Array.from(event.target.files || [])); event.target.value = '' }} />
            <Input
              aria-label="首句设计需求"
              className="h-12 min-w-0 border-0 bg-transparent px-1 text-base focus-visible:ring-0"
              placeholder="例如：帮我设计一组咖啡店开业海报，暖色纸张质感"
              value={prompt}
              disabled={submitting}
              onChange={(event) => setPrompt(event.target.value)}
              onPaste={(event) => {
                const files = Array.from(event.clipboardData.files)
                if (files.length) { event.preventDefault(); addFiles(files) }
              }}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void create() }}
            />
            <Button size="lg" className="shrink-0 whitespace-nowrap" disabled={!prompt.trim() || submitting || creating} onClick={() => void create()}>
              {submitting ? <Loader2 className="animate-spin" /> : createdProject ? '重试上传并发送' : '创建项目'}{!submitting && <ArrowUp />}
            </Button>
          </div>
          <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-xs text-primary"><Sparkles className="size-3.5" />Agent</span>
        </div>
        {(localError || error) && <p role="alert" className="mt-3 text-sm text-destructive">{localError || error}</p>}
        {createdProject && !submitting && <Button variant="ghost" size="sm" className="mt-2" onClick={() => navigate(`/project/${createdProject.id}`)}>打开已创建项目</Button>}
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

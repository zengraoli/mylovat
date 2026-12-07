import { useMemo, useRef, useState } from 'react'
import { ChevronRight, Download, ImagePlus, Link2, MoreHorizontal, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import type { ProjectReference } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const ORIGIN_LABELS = { uploaded: '上传', generated: '生成', edited: '改图' }

function ReferenceCard({ reference }: { reference: ProjectReference }) {
  const [note, setNote] = useState(reference.note)
  const [placing, setPlacing] = useState(false)
  const activePageId = useStore((s) => s.activePageId)
  const chatRefIds = useStore((s) => s.chatRefIds)
  const addChatRef = useStore((s) => s.addChatRef)
  const removeChatRef = useStore((s) => s.removeChatRef)
  const removeReference = useStore((s) => s.removeReference)
  const upsertReference = useStore((s) => s.upsertReference)
  const upsertItem = useStore((s) => s.upsertItem)
  const toast = useStore((s) => s.toast)
  const cited = chatRefIds.includes(reference.asset_id)

  const saveNote = async () => {
    if (note.trim() === reference.note) return
    try {
      upsertReference(await api.updateReference(reference.id, note.trim()))
    } catch (error: any) {
      toast(error.message)
      setNote(reference.note)
    }
  }

  const place = async () => {
    if (!activePageId || placing) return
    setPlacing(true)
    try {
      upsertItem(await api.placeReference(reference.id, activePageId))
      toast('已添加到当前页面，原参考图未修改', 'success')
    } catch (error: any) {
      toast(error.message)
    } finally {
      setPlacing(false)
    }
  }

  return (
    <article className={`min-w-0 rounded-lg border bg-panel2 p-1.5 ${cited ? 'border-primary' : 'border-border'}`}>
      <img src={reference.asset.url} alt={reference.name} title={reference.name} className="aspect-square w-full rounded object-cover" />
      <p className="mt-1.5 truncate text-xs font-medium text-foreground" title={reference.name}>{reference.name}</p>
      <p className="mt-0.5 text-[10px] text-dim">{ORIGIN_LABELS[reference.origin]} · {reference.asset.width}×{reference.asset.height}</p>
      <Input
        value={note}
        maxLength={200}
        placeholder="用途说明"
        title={note || '例如：只参考配色'}
        className="mt-1.5 h-7 border-0 bg-card px-1.5 text-[11px] focus-visible:ring-1"
        onChange={(event) => setNote(event.target.value)}
        onBlur={saveNote}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      <button
        className={`mt-1.5 w-full cursor-pointer rounded px-1 py-1 text-[11px] ${cited ? 'bg-accent text-primary' : 'bg-card text-muted-foreground hover:text-foreground'}`}
        onClick={() => cited ? removeChatRef(reference.asset_id) : addChatRef(reference.asset_id)}
      >
        {cited ? '✓ 已引用到对话' : '引用到对话'}
      </button>
      <div className="mt-1 flex items-center gap-1">
        <button className="min-w-0 flex-1 cursor-pointer truncate rounded px-1 py-1 text-[10px] text-muted-foreground hover:bg-card hover:text-foreground" disabled={placing} onClick={place}>
          {placing ? '添加中…' : '添加到画布'}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button title="更多操作" className="cursor-pointer rounded p-1 text-dim hover:bg-card hover:text-foreground"><MoreHorizontal className="size-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <a href={reference.asset.download_url}><Download /> 下载</a>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-destructive"
              onClick={async () => {
                try {
                  await api.deleteReference(reference.id)
                  removeReference(reference.id)
                } catch (error: any) {
                  toast(error.message)
                }
              }}
            >
              <Trash2 /> 移出参考
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  )
}

export default function ReferencePanel({ projectId, onCollapse }: { projectId: string; onCollapse: () => void }) {
  const references = useStore((s) => s.references)
  const upsertReference = useStore((s) => s.upsertReference)
  const toast = useStore((s) => s.toast)
  const [query, setQuery] = useState('')
  const [origin, setOrigin] = useState('')
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest')
  const [urlOpen, setUrlOpen] = useState(false)
  const [url, setUrl] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return references
      .filter((ref) => (!needle || ref.name.toLowerCase().includes(needle)) && (!origin || ref.origin === origin))
      .sort((a, b) => sort === 'newest' ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at))
  }, [references, query, origin, sort])

  const addUrl = async () => {
    if (!url.trim()) return
    try {
      const result = await api.addReferenceUrl(projectId, url.trim())
      upsertReference(result.reference)
      setUrl('')
      setUrlOpen(false)
    } catch (error: any) {
      toast(error.message)
    }
  }

  return (
    <div className="flex h-full flex-col" onKeyDown={(event) => event.stopPropagation()}>
      <div className="flex h-12 shrink-0 items-center border-b border-border px-3">
        <h2 className="text-sm font-semibold">参考</h2>
        <span className="ml-2 text-xs text-dim">{references.length || ''}</span>
        <div className="ml-auto flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button title="新增参考" className="cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card hover:text-foreground"><Plus className="size-4" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => fileRef.current?.click()}><Upload /> 上传本地图片</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setUrlOpen(true)}><Link2 /> 添加图片链接</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button title="折叠参考栏" onClick={onCollapse} className="cursor-pointer rounded p-1.5 text-dim hover:bg-card hover:text-foreground"><ChevronRight className="size-4" /></button>
        </div>
      </div>

      {references.length > 2 && (
        <div className="space-y-2 border-b border-border p-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-dim" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索参考素材" className="h-8 pl-8 text-xs" />
            {query && <button className="absolute right-2 top-2 text-dim hover:text-foreground" onClick={() => setQuery('')}><X className="size-3.5" /></button>}
          </div>
          <div className="flex gap-2">
            <select aria-label="来源筛选" value={origin} onChange={(event) => setOrigin(event.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-panel2 px-2 text-xs text-muted-foreground">
              <option value="">全部来源</option>
              <option value="uploaded">上传</option>
              <option value="generated">生成</option>
              <option value="edited">改图</option>
            </select>
            <select aria-label="排序" value={sort} onChange={(event) => setSort(event.target.value as 'newest' | 'oldest')} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-panel2 px-2 text-xs text-muted-foreground">
              <option value="newest">最近添加</option>
              <option value="oldest">最早添加</option>
            </select>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3">
        {references.length === 0 ? (
          <div className="mt-16 space-y-4 px-2 text-center">
            <ImagePlus className="mx-auto size-7 text-dim" />
            <p className="text-xs leading-5 text-muted-foreground">对话或画布中上传的图片会出现在这里，也可以直接添加参考。</p>
            <div className="flex justify-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}><Upload /> 上传文件</Button>
              <Button variant="secondary" size="sm" onClick={() => setUrlOpen(true)}><Link2 /> 链接</Button>
            </div>
          </div>
        ) : visible.length === 0 ? (
          <p className="mt-12 text-center text-xs text-dim">没有符合筛选条件的参考素材</p>
        ) : (
          <div className="grid grid-cols-2 items-start gap-2">
            {visible.map((reference) => <ReferenceCard key={reference.id} reference={reference} />)}
          </div>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={async (event) => {
          const files = Array.from(event.target.files || [])
          if (files.length) {
            try {
              const result = await api.uploadReferences(projectId, files)
              result.references.forEach(upsertReference)
            } catch (error: any) {
              toast(error.message)
            }
          }
          event.target.value = ''
        }}
      />
      <Popover open={urlOpen} onOpenChange={setUrlOpen}>
        <PopoverTrigger asChild><span className="hidden" /></PopoverTrigger>
        <PopoverContent side="right" className="w-72">
          <p className="mb-2 text-sm text-muted-foreground">图片只进入参考库，不会自动放到画布</p>
          <div className="flex gap-1.5">
            <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" onKeyDown={(event) => event.key === 'Enter' && addUrl()} />
            <Button size="sm" onClick={addUrl} disabled={!url.trim()}>添加</Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

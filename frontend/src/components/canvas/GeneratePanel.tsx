import { useRef, useState } from 'react'
import { Library, Link2, Loader2, Settings2, Sparkles, Upload, X } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import { mergeRefIds } from '@/lib/refs'
import type { Draft } from '@/store'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import ImageSettingsControls from '@/components/ImageSettingsControls'
import CostHint from '@/components/CostHint'

interface Props {
  projectId: string
  pageId: string
  draft: Draft
  onChange: (draft: Draft) => void
  onClose: () => void
  onPickFromCanvas: () => void
  onToast: (text: string) => void
}

export default function GeneratePanel({ projectId, pageId, draft, onChange, onClose, onPickFromCanvas, onToast }: Props) {
  const [generating, setGenerating] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [urlOpen, setUrlOpen] = useState(false)
  const references = useStore((s) => s.references)
  const capabilities = useStore((s) => s.capabilities)
  const capabilitiesError = useStore((s) => s.capabilitiesError)
  const sizeError = useStore((s) => s.imageSizeError)
  const setSizeError = useStore((s) => s.setImageSizeError)
  const [url, setUrl] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const submitLock = useRef(false)

  const generate = async () => {
    if (!draft.prompt.trim() || generating || submitLock.current || sizeError || !capabilities) return
    submitLock.current = true
    setGenerating(true)
    const snapshot = {
      prompt: draft.prompt.trim(),
      model: draft.model,
      size: draft.size,
      ratio: draft.ratio,
      quality: draft.quality,
      complexity: draft.complexity,
      n: draft.n,
      reference_asset_ids: [...draft.reference_asset_ids],
      page_id: pageId,
      x: draft.x,
      y: draft.y,
    }
    try {
      await api.generate(projectId, snapshot)
      onClose()
    } catch (e: any) {
      onToast(e.message)
    } finally {
      submitLock.current = false
      setGenerating(false)
    }
  }

  const addRef = (assetId: string) => {
    if (!draft.reference_asset_ids.includes(assetId)) {
      onChange({ ...draft, reference_asset_ids: [...draft.reference_asset_ids, assetId] })
    }
  }

  const model = capabilities?.models[draft.model]
  return (
    <div className="w-[360px] max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-popover p-3 shadow-2xl" onKeyDown={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-medium text-primary"><Sparkles className="size-3.5" /> 直接出图</span>
        <button aria-label="关闭出图面板" className="cursor-pointer text-muted-foreground hover:text-foreground" onClick={onClose}><X className="size-4" /></button>
      </div>

      {draft.reference_asset_ids.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {draft.reference_asset_ids.map((id) => (
            <div key={id} className="group relative">
              <img src={`/api/assets/${id}/file`} className="size-10 rounded border border-border object-cover" />
              <button aria-label="移除参考图" className="absolute -right-1 -top-1 hidden cursor-pointer rounded-full bg-card p-0.5 group-hover:block" onClick={() => onChange({ ...draft, reference_asset_ids: draft.reference_asset_ids.filter((r) => r !== id) })}><X className="size-3" /></button>
            </div>
          ))}
        </div>
      )}
      <div className="mb-2 flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}><Upload /> 参考图</Button>
        <Popover open={libraryOpen} onOpenChange={setLibraryOpen}>
          <PopoverTrigger asChild><Button variant="ghost" size="sm"><Library /> 参考库</Button></PopoverTrigger>
          <PopoverContent className="max-h-64 w-72 overflow-y-auto">
            <p className="mb-2 text-sm text-muted-foreground">与对话共用项目参考素材</p>
            {references.length === 0 ? <p className="py-4 text-center text-xs text-dim">参考库还是空的</p> : (
              <div className="space-y-1">
                {references.map((ref) => (
                  <button key={ref.id} className="flex w-full cursor-pointer items-center gap-2 rounded p-1.5 text-left hover:bg-card" onClick={() => {
                    onChange({ ...draft, reference_asset_ids: mergeRefIds(draft.reference_asset_ids, [ref.asset_id]) })
                    setLibraryOpen(false)
                  }}>
                    <img src={ref.asset.url} className="size-9 rounded object-cover" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-xs text-foreground">{ref.name}</span><span className="block truncate text-xs text-dim">{ref.note || `${ref.asset.width}×${ref.asset.height}`}</span></span>
                  </button>
                ))}
              </div>
            )}
          </PopoverContent>
        </Popover>
        <Button variant="ghost" size="sm" onClick={onPickFromCanvas}><Sparkles /> 从画布选</Button>
        <Popover open={urlOpen} onOpenChange={setUrlOpen}>
          <PopoverTrigger asChild><Button variant="ghost" size="sm"><Link2 /> 链接</Button></PopoverTrigger>
          <PopoverContent className="w-72">
            <p className="mb-2 text-sm text-muted-foreground">粘贴图片链接，由服务端下载（仅 http/https）</p>
            <div className="flex gap-1.5">
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
              <Button size="sm" onClick={async () => {
                try {
                  const resp = await api.uploadUrl(projectId, url.trim(), pageId)
                  addRef(resp.item.asset_id!)
                  setUrlOpen(false)
                  setUrl('')
                } catch (e: any) { onToast(e.message) }
              }}>添加</Button>
            </div>
          </PopoverContent>
        </Popover>
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={async (e) => {
          const files = Array.from(e.target.files || [])
          if (!files.length) return
          try {
            const resp = await api.uploadFiles(projectId, files, pageId)
            const newIds = resp.items.map((it) => it.asset_id).filter((id): id is string => !!id)
            onChange({ ...draft, reference_asset_ids: mergeRefIds(draft.reference_asset_ids, newIds) })
          } catch (err: any) { onToast(err.message) }
          e.target.value = ''
        }} />
      </div>

      <Textarea rows={4} placeholder="描述你想生成的图片，包括主体、风格、配色和画面上的文字" value={draft.prompt} onChange={(e) => onChange({ ...draft, prompt: e.target.value })} />
      {capabilitiesError && <p role="alert" className="mt-2 text-xs text-[#FFB1B1]">模型能力加载失败：{capabilitiesError}</p>}

      <div className="mt-2">
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="secondary" size="sm" className="max-w-full whitespace-nowrap"><Settings2 /> <span className="truncate">{model?.label || '加载模型'} · {draft.size === 'auto' ? '自动尺寸' : draft.size} · {draft.n}张</span></Button>
          </PopoverTrigger>
          <PopoverContent className="max-h-[70vh] w-[380px] max-w-[calc(100vw-2rem)] overflow-y-auto">
            <ImageSettingsControls settings={draft} capabilities={capabilities} onChange={(patch) => onChange({ ...draft, ...patch })} n={draft.n} onCountChange={(n) => onChange({ ...draft, n })} sizeError={sizeError} onSizeError={setSizeError} idPrefix="canvas-generate" />
            <div className="mt-3 border-t border-border pt-3"><CostHint settings={draft} n={draft.n} /></div>
          </PopoverContent>
        </Popover>
      </div>
      <div className="my-2"><CostHint settings={draft} n={draft.n} /></div>
      <Button size="sm" className="w-full whitespace-nowrap" onClick={generate} disabled={!draft.prompt.trim() || generating || Boolean(sizeError) || !capabilities}>
        {generating ? <Loader2 className="animate-spin" /> : <Sparkles />} 生成
      </Button>
    </div>
  )
}

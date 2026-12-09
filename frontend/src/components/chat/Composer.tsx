import { useCallback, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, ImagePlus, MessageSquareText, Settings2, Square, X } from 'lucide-react'
import { api } from '@/api'
import { defaultImageSettings, useStore } from '@/store'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import ImageSettingsControls from '@/components/ImageSettingsControls'
import CostHint from '@/components/CostHint'
import type { CanvasItem, ComposerDraft, ImageSettings } from '@/types'

const EMPTY_ITEMS: CanvasItem[] = []
const EMPTY_SELECTION: string[] = []
const DEFAULT_DRAFT: ComposerDraft = { mode: 'agent', prompt: '', n: 1 }

export default function Composer({ projectId }: { projectId: string }) {
  const [busy, setBusy] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [uploading, setUploading] = useState(false)
  const activePageId = useStore((s) => s.activePageId)
  const items = useStore((s) => activePageId ? s.itemsByPage[activePageId] || EMPTY_ITEMS : EMPTY_ITEMS)
  const selectedIds = useStore((s) => activePageId ? s.selectedByPage[activePageId] || EMPTY_SELECTION : EMPTY_SELECTION)
  const references = useStore((s) => s.references)
  const agentRunning = useStore((s) => s.agentRunning)
  const chatRefIds = useStore((s) => s.chatRefIds)
  const addChatRef = useStore((s) => s.addChatRef)
  const removeChatRef = useStore((s) => s.removeChatRef)
  const toast = useStore((s) => s.toast)
  const project = useStore((s) => s.project)
  const capabilities = useStore((s) => s.capabilities)
  const capabilitiesError = useStore((s) => s.capabilitiesError)
  const sizeError = useStore((s) => s.imageSizeError)
  const setSizeError = useStore((s) => s.setImageSizeError)
  const composer = useStore((s) => s.composerDrafts[projectId] || DEFAULT_DRAFT)
  const annotationDraft = useStore((s) => s.annotationDraft)
  const setAnnotationDraft = useStore((s) => s.setAnnotationDraft)
  const setText = useStore((s) => s.setComposerText)
  const setCount = useStore((s) => s.setComposerCount)
  const setMode = useStore((s) => s.setGenerationMode)
  const updateSettings = useStore((s) => s.updateImageSettings)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const uploadingRef = useRef(false)
  const submitLock = useRef(false)
  const text = composer.prompt
  const mode = composer.mode
  const settings = project?.image_settings || defaultImageSettings(capabilities)

  const uploadFiles = useCallback(async (files: File[]) => {
    if (!activePageId || uploadingRef.current || files.length === 0) return
    const images = files.filter((file) => file.type.startsWith('image/'))
    if (images.length !== files.length) toast('只能添加图片文件，非图片文件已忽略')
    if (images.length === 0) return
    uploadingRef.current = true
    setUploading(true)
    try {
      const resp = await api.uploadFiles(projectId, images, activePageId)
      resp.items.forEach((item) => item.asset_id && addChatRef(item.asset_id))
    } catch (error: any) {
      toast(error.message)
    } finally {
      uploadingRef.current = false
      setUploading(false)
    }
  }, [activePageId, projectId, addChatRef, toast])

  const selectedAssets = items.filter((item) => selectedIds.includes(item.id) && item.asset_id && item.status === 'ready').map((item) => item.asset_id!)
  const refIds = Array.from(new Set([...selectedAssets, ...chatRefIds]))
  const referenceFor = (assetId: string) => references.find((ref) => ref.asset_id === assetId)
  const model = capabilities?.models[settings.model]

  const send = async () => {
    const needsText = mode === 'image'
    if (mode === 'image' && annotationDraft) {
      toast('图片标注需要通过 Agent 发送，请切换工作方式')
      return
    }
    if ((needsText ? !text.trim() : !text.trim() && refIds.length === 0 && !annotationDraft) || busy || submitLock.current || uploading || uploadingRef.current || (mode === 'agent' && agentRunning) || !activePageId || sizeError || !capabilities) return
    submitLock.current = true
    setBusy(true)
    const snapshot: ImageSettings = { ...settings }
    const promptSnapshot = text.trim()
    const refsSnapshot = [...refIds]
    try {
      if (mode === 'image') {
        await api.generate(projectId, {
          prompt: promptSnapshot, ...snapshot, n: composer.n,
          reference_asset_ids: refsSnapshot, page_id: activePageId,
        })
      } else {
        let annotationId = annotationDraft?.annotationId
        if (annotationDraft && !annotationId) {
          const result = await api.createAnnotation(projectId, annotationDraft.sourceItemId, annotationDraft.markup, annotationDraft.comments)
          annotationId = result.annotation.id
          setAnnotationDraft({ ...annotationDraft, annotationId })
        }
        if (annotationId) await api.sendMessage(projectId, promptSnapshot, refsSnapshot, activePageId, snapshot, annotationId)
        else await api.sendMessage(projectId, promptSnapshot, refsSnapshot, activePageId, snapshot)
      }
      if (mode === 'agent') {
        setText('')
        chatRefIds.forEach(removeChatRef)
        setAnnotationDraft(null)
      }
    } catch (error: any) {
      toast(error.message)
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-border p-3">
      {annotationDraft && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-panel2 p-1.5 text-xs" data-testid="annotation-draft">
          <img src={`/api/assets/${annotationDraft.sourceAssetId}/file`} alt="标注原图" className="size-10 rounded object-cover" />
          <MessageSquareText className="size-3.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1 truncate">图片标注·{annotationDraft.comments.length} 条说明</span>
          <button title="移除图片标注" aria-label="移除图片标注" className="cursor-pointer rounded p-1 text-dim hover:text-foreground" onClick={() => setAnnotationDraft(null)}><X className="size-3.5" /></button>
        </div>
      )}
      {refIds.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {refIds.map((id) => {
            const reference = referenceFor(id)
            return (
              <span key={id} title={reference?.note || reference?.name} className="flex max-w-full items-center gap-1 rounded bg-panel2 px-1.5 py-0.5 text-xs text-primary">
                <span className="truncate">▧ {reference?.name || '图片'}{reference?.note ? ` · ${reference.note}` : ''}</span>
                {chatRefIds.includes(id) && <button title="取消引用" className="shrink-0 cursor-pointer text-dim hover:text-foreground" onClick={() => removeChatRef(id)}><X className="size-3" /></button>}
              </span>
            )
          })}
        </div>
      )}
      <div
        data-testid="composer-dropzone"
        data-mode={mode}
        data-dragging={dragActive ? 'true' : 'false'}
        aria-busy={uploading}
        className={`rounded-xl border bg-panel2 p-2 transition-colors ${dragActive ? 'border-primary ring-2 ring-primary/30' : 'border-border'}`}
        onDragEnter={(event) => { event.preventDefault(); dragDepth.current += 1; setDragActive(true) }}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }}
        onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragActive(false) }}
        onDrop={(event) => {
          event.preventDefault(); event.stopPropagation(); dragDepth.current = 0; setDragActive(false)
          uploadFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <Textarea
          id="composer-input"
          rows={3}
          className="border-0 bg-transparent focus-visible:ring-0"
          placeholder={mode === 'agent' ? '说一句需求，或选中图片后说怎么改…' : '输入提示词，直接生成图片，不经过 Agent…'}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
        />
        <div className="mb-2 flex flex-wrap items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="whitespace-nowrap" title="工作方式">{mode === 'agent' ? 'Agent' : '图像'}<ChevronDown /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setMode('agent')}>Agent</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setMode('image')}>图像 · 直接生成，不经过 Agent</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className="max-w-full whitespace-nowrap" title="图像生成参数"><Settings2 /><span className="truncate">{model?.label || '模型加载中'}</span></Button>
            </PopoverTrigger>
            <PopoverContent className="max-h-[70vh] w-[380px] max-w-[calc(100vw-2rem)] overflow-y-auto">
              <ImageSettingsControls settings={settings} capabilities={capabilities} onChange={updateSettings} n={composer.n} onCountChange={setCount} sizeError={sizeError} onSizeError={setSizeError} idPrefix="composer" />
              <div className="mt-3 border-t border-border pt-3"><CostHint settings={settings} n={mode === 'agent' ? 1 : composer.n} mode={mode} /></div>
            </PopoverContent>
          </Popover>
          {mode === 'image' && <span className="text-xs text-dim">{settings.size === 'auto' ? '自动尺寸' : settings.size} · {composer.n} 张</span>}
        </div>
        {capabilitiesError && <p role="alert" className="mb-2 text-xs text-[#FFB1B1]">模型能力加载失败：{capabilitiesError}</p>}
        {sizeError && <p role="alert" className="mb-2 text-xs text-[#FFB1B1]">{sizeError}</p>}
        <div className="mb-2"><CostHint settings={settings} n={mode === 'agent' ? 1 : composer.n} mode={mode} /></div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <button title="上传参考图（同时放到当前画布）" disabled={uploading} className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card disabled:cursor-not-allowed disabled:opacity-40" onClick={() => fileRef.current?.click()}><ImagePlus className="size-4" /></button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => {
            uploadFiles(Array.from(event.target.files || []))
            event.target.value = ''
          }} />
          <div className="flex shrink-0 items-center gap-2">
            {agentRunning && <button title="停止" className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-orange text-[#302A1D]" onClick={() => api.stopAgent(projectId).catch(() => {})}><Square className="size-3.5" /></button>}
            {(mode === 'image' || !agentRunning) && (
              <button
                title={mode === 'image' ? '生成' : '发送'}
                disabled={busy || uploading || Boolean(sizeError) || !capabilities || (mode === 'image' ? !text.trim() : !text.trim() && refIds.length === 0 && !annotationDraft)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-30"
                onClick={send}
              ><ArrowUp className="size-4" /></button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

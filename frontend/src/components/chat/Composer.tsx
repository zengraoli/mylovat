import { useCallback, useRef, useState } from 'react'
import { ArrowUp, ImagePlus, Square, X } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import { Textarea } from '@/components/ui/textarea'
import type { CanvasItem } from '@/types'

const EMPTY_ITEMS: CanvasItem[] = []
const EMPTY_SELECTION: string[] = []

export default function Composer({ projectId }: { projectId: string }) {
  const [text, setText] = useState('')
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
  const fileRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const uploadingRef = useRef(false)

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

  const send = async () => {
    if ((!text.trim() && refIds.length === 0) || busy || uploading || uploadingRef.current || agentRunning || !activePageId) return
    setBusy(true)
    try {
      await api.sendMessage(projectId, text.trim(), refIds, activePageId)
      setText('')
      chatRefIds.forEach(removeChatRef)
    } catch (error: any) {
      toast(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-border p-3">
      {refIds.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {refIds.map((id) => {
            const reference = referenceFor(id)
            return (
              <span key={id} title={reference?.note || reference?.name} className="flex max-w-full items-center gap-1 rounded bg-panel2 px-1.5 py-0.5 text-xs text-primary">
                <span className="truncate">▧ {reference?.name || '图片'}{reference?.note ? ` · ${reference.note}` : ''}</span>
                {chatRefIds.includes(id) && (
                  <button title="取消引用" className="shrink-0 cursor-pointer text-dim hover:text-foreground" onClick={() => removeChatRef(id)}><X className="size-3" /></button>
                )}
              </span>
            )
          })}
        </div>
      )}
      <div
        data-testid="composer-dropzone"
        data-dragging={dragActive ? 'true' : 'false'}
        aria-busy={uploading}
        className={`rounded-xl border bg-panel2 p-2 transition-colors ${dragActive ? 'border-primary ring-2 ring-primary/30' : 'border-border'}`}
        onDragEnter={(event) => {
          event.preventDefault()
          dragDepth.current += 1
          setDragActive(true)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={(event) => {
          event.preventDefault()
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0) setDragActive(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          dragDepth.current = 0
          setDragActive(false)
          uploadFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <Textarea
          rows={3}
          className="border-0 bg-transparent focus-visible:ring-0"
          placeholder="说一句需求，或选中图片后说怎么改…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
        />
        <div className="mt-1 flex items-center justify-between">
          <button title="上传参考图（同时放到当前画布）" disabled={uploading} className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card disabled:cursor-not-allowed disabled:opacity-40" onClick={() => fileRef.current?.click()}><ImagePlus className="size-4" /></button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => {
              uploadFiles(Array.from(event.target.files || []))
              event.target.value = ''
            }}
          />
          {agentRunning ? (
            <button title="停止" className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-orange text-[#302A1D]" onClick={() => api.stopAgent(projectId).catch(() => {})}><Square className="size-3.5" /></button>
          ) : (
            <button
              title="发送"
              disabled={uploading || (!text.trim() && refIds.length === 0)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-30"
              onClick={send}
            ><ArrowUp className="size-4" /></button>
          )}
        </div>
      </div>
    </div>
  )
}

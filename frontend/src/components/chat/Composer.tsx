import { useRef, useState } from 'react'
import { ArrowUp, ImagePlus, Square, X } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import { Textarea } from '@/components/ui/textarea'

export default function Composer({ projectId }: { projectId: string }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const items = useStore((s) => s.items)
  const selectedIds = useStore((s) => s.selectedIds)
  const agentRunning = useStore((s) => s.agentRunning)
  const chatRefIds = useStore((s) => s.chatRefIds)
  const addChatRef = useStore((s) => s.addChatRef)
  const removeChatRef = useStore((s) => s.removeChatRef)
  const toast = useStore((s) => s.toast)
  const fileRef = useRef<HTMLInputElement>(null)

  // 画布上选中的图片自动成为对话引用
  const selectedAssets = items.filter((i) => selectedIds.includes(i.id) && i.asset_id && i.status === 'ready').map((i) => i.asset_id!)
  const refIds = Array.from(new Set([...selectedAssets, ...chatRefIds]))
  const refName = (assetId: string) => items.find((i) => i.asset_id === assetId)?.name || '图片'

  const send = async () => {
    if ((!text.trim() && refIds.length === 0) || busy || agentRunning) return
    setBusy(true)
    try {
      await api.sendMessage(projectId, text.trim(), refIds)
      setText('')
      chatRefIds.forEach((id) => removeChatRef(id))
    } catch (e: any) {
      toast(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-border p-3">
      {refIds.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {refIds.map((id) => (
            <span key={id} className="flex items-center gap-1 rounded bg-panel2 px-1.5 py-0.5 text-xs text-primary">
              ▧ {refName(id)}
              {chatRefIds.includes(id) && (
                <button className="cursor-pointer text-dim hover:text-foreground" onClick={() => removeChatRef(id)}>
                  <X className="size-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div className="rounded-xl border border-border bg-panel2 p-2">
        <Textarea
          rows={3}
          className="border-0 bg-transparent focus-visible:ring-0"
          placeholder="说一句需求，或选中图片后说怎么改…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="mt-1 flex items-center justify-between">
          <button title="上传参考图（同时放到画布）" className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card" onClick={() => fileRef.current?.click()}>
            <ImagePlus className="size-4" />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const files = Array.from(e.target.files || [])
              if (!files.length) return
              try {
                const resp = await api.uploadFiles(projectId, files)
                resp.items.forEach((it) => it.asset_id && addChatRef(it.asset_id))
              } catch (err: any) {
                toast(err.message)
              }
              e.target.value = ''
            }}
          />
          {agentRunning ? (
            <button title="停止" className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-orange text-[#302A1D]" onClick={() => api.stopAgent(projectId).catch(() => {})}>
              <Square className="size-3.5" />
            </button>
          ) : (
            <button
              title="发送"
              disabled={!text.trim() && refIds.length === 0}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-30"
              onClick={send}
            >
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

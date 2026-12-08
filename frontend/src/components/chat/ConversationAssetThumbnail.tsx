import { useRef, useState } from 'react'
import { Check, Image as ImageIcon, Plus } from 'lucide-react'
import { useStore } from '@/store'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

export default function ConversationAssetThumbnail({ projectId, assetId, name = '对话图片' }: { projectId: string; assetId: string; name?: string }) {
  const [preview, setPreview] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const added = useStore((state) => state.chatRefIds.includes(assetId))
  const add = useStore((state) => state.addAssetToConversation)
  const remove = useStore((state) => state.removeChatRef)

  const toggleReference = async () => {
    if (running.current) return
    if (added) {
      remove(assetId)
      return
    }
    running.current = true
    setBusy(true)
    try {
      await add(projectId, assetId)
    } catch {}
    finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <div className="relative size-16 shrink-0 overflow-hidden rounded-md border border-border bg-panel2" data-asset-id={assetId}>
        <button
          type="button"
          aria-label="预览图片"
          className="size-full cursor-pointer"
          onClick={(event) => { event.stopPropagation(); setPreview(true) }}
        >
          {failed ? <ImageIcon className="m-auto size-5 text-dim" /> : (
            <img src={`/api/assets/${assetId}/file`} alt={name} className="size-full object-cover" onError={() => setFailed(true)} />
          )}
        </button>
        <button
          type="button"
          aria-label={added ? '取消参考' : '加入参考'}
          title={added ? '取消参考' : '加入参考'}
          disabled={busy}
          className={`absolute bottom-0.5 right-0.5 flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-1 text-[10px] shadow ${added ? 'bg-primary text-primary-foreground' : 'bg-popover/95 text-primary hover:bg-accent'}`}
          onClick={(event) => { event.stopPropagation(); void toggleReference() }}
        >
          {added ? <Check className="size-3" /> : <Plus className="size-3" />}{added ? '已加入' : '参考'}
        </button>
      </div>
      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="max-w-[min(90vw,900px)]" onClick={(event) => event.stopPropagation()}>
          <DialogTitle>{name}</DialogTitle>
          <img src={`/api/assets/${assetId}/file`} alt={name} className="mt-3 max-h-[75vh] w-full object-contain" />
        </DialogContent>
      </Dialog>
    </>
  )
}

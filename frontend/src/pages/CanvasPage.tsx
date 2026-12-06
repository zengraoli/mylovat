import { useCallback, useEffect, useRef } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import Logo from '@/components/Logo'
import ChatPanel from '@/components/chat/ChatPanel'
import CanvasBoard from '@/components/canvas/CanvasBoard'

export default function CanvasPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const load = useStore((s) => s.load)
  const connect = useStore((s) => s.connect)
  const disconnect = useStore((s) => s.disconnect)
  const project = useStore((s) => s.project)
  const agentRunning = useStore((s) => s.agentRunning)
  const toast = useStore((s) => s.toast)
  const initialSent = useRef(false)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    load(id)
      .then(() => {
        if (cancelled) return
        connect(id)
        const initialPrompt = (location.state as any)?.initialPrompt
        if (initialPrompt && !initialSent.current) {
          initialSent.current = true
          api.sendMessage(id, initialPrompt, []).catch((e) => toast(e.message))
        }
      })
      .catch((e) => toast(e.message))
    return () => {
      cancelled = true
      disconnect()
    }
  }, [id])

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!id || files.length === 0) return
      const images = files.filter((f) => f.type.startsWith('image/'))
      if (images.length === 0) return
      try {
        await api.uploadFiles(id, images)
      } catch (e: any) {
        toast(e.message)
      }
    },
    [id],
  )

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      const files = Array.from(e.clipboardData?.files || [])
      if (files.length) {
        uploadFiles(files)
        return
      }
      const text = e.clipboardData?.getData('text')?.trim()
      if (text && /^https?:\/\/\S+\.(png|jpe?g|webp|gif|bmp)(\?\S*)?$/i.test(text) && id) {
        api.uploadUrl(id, text).catch((err) => toast(err.message || '图片链接下载失败'))
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [id, uploadFiles])

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
        <Link to="/" className="text-muted-foreground hover:text-foreground" title="返回项目列表">
          <ArrowLeft className="size-4" />
        </Link>
        <Logo size={22} />
        <span className="ml-2 truncate text-sm text-muted-foreground">{project?.name || '…'}</span>
        <div className="ml-auto flex items-center gap-1.5 text-xs text-dim">
          <span className={`inline-block size-1.5 rounded-full ${agentRunning ? 'bg-orange' : 'bg-primary'}`} />
          {agentRunning ? 'Agent 工作中' : '已自动保存'}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[380px] shrink-0 flex-col border-r border-border bg-panel">
          <ChatPanel projectId={id!} />
        </aside>
        <main className="min-w-0 flex-1">
          <CanvasBoard projectId={id!} onUploadFiles={uploadFiles} />
        </main>
      </div>
    </div>
  )
}

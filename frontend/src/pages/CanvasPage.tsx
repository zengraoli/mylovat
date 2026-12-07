import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import Logo from '@/components/Logo'
import ChatPanel from '@/components/chat/ChatPanel'
import CanvasBoard from '@/components/canvas/CanvasBoard'
import ReferencePanel from '@/components/references/ReferencePanel'
import PageTabs from '@/components/pages/PageTabs'

export default function CanvasPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const load = useStore((s) => s.load)
  const connect = useStore((s) => s.connect)
  const disconnect = useStore((s) => s.disconnect)
  const project = useStore((s) => s.project)
  const activePageId = useStore((s) => s.activePageId)
  const agentRunning = useStore((s) => s.agentRunning)
  const toast = useStore((s) => s.toast)
  const initialSent = useRef(false)
  const [referenceOpen, setReferenceOpen] = useState(() => {
    const saved = localStorage.getItem('mylovart:reference-panel')
    return saved ? saved === 'open' : window.innerWidth >= 1280
  })

  const toggleReferences = () => {
    setReferenceOpen((open) => {
      localStorage.setItem('mylovart:reference-panel', open ? 'closed' : 'open')
      return !open
    })
  }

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
          api.sendMessage(id, initialPrompt, [], useStore.getState().activePageId || undefined).catch((error) => toast(error.message))
        }
      })
      .catch((error) => toast(error.message))
    return () => {
      cancelled = true
      disconnect()
    }
  }, [id])

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!id || !activePageId || files.length === 0) return
      const images = files.filter((file) => file.type.startsWith('image/'))
      if (images.length === 0) return
      try {
        await api.uploadFiles(id, images, activePageId)
      } catch (error: any) {
        toast(error.message)
      }
    },
    [id, activePageId],
  )

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      const files = Array.from(event.clipboardData?.files || [])
      if (files.length) {
        uploadFiles(files)
        return
      }
      const text = event.clipboardData?.getData('text')?.trim()
      if (text && /^https?:\/\/\S+\.(png|jpe?g|webp|gif|bmp)(\?\S*)?$/i.test(text) && id && activePageId) {
        api.uploadUrl(id, text, activePageId).catch((error) => toast(error.message || '图片链接下载失败'))
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [id, activePageId, uploadFiles])

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
        <Link to="/" className="text-muted-foreground hover:text-foreground" title="返回项目列表"><ArrowLeft className="size-4" /></Link>
        <Logo size={22} />
        <span className="ml-2 truncate text-sm text-muted-foreground">{project?.name || '…'}</span>
        <div className="ml-auto flex items-center gap-1.5 text-xs text-dim">
          <span className={`inline-block size-1.5 rounded-full ${agentRunning ? 'bg-orange' : 'bg-primary'}`} />
          {agentRunning ? 'Agent 工作中' : '已自动保存'}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[360px] shrink-0 flex-col border-r border-border bg-panel">
          <div className="flex h-11 shrink-0 items-center border-b border-border px-4 text-sm font-medium">设计对话</div>
          <ChatPanel projectId={id!} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center border-b border-border bg-panel">
            <button
              title={referenceOpen ? '折叠参考栏' : '展开参考栏'}
              onClick={toggleReferences}
              className={`ml-3 flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-xs ${referenceOpen ? 'bg-card text-foreground' : 'text-muted-foreground hover:bg-card'}`}
            >
              {referenceOpen ? <PanelLeftClose className="size-3.5" /> : <PanelLeftOpen className="size-3.5" />}
              参考
            </button>
            <div className="ml-2 h-5 w-px shrink-0 bg-border" />
            <PageTabs />
          </div>
          <div className="flex min-h-0 flex-1">
            {referenceOpen && (
              <aside className="w-[300px] shrink-0 border-r border-border bg-panel">
                <ReferencePanel projectId={id!} onCollapse={toggleReferences} />
              </aside>
            )}
            <main className="min-w-0 flex-1">
              {activePageId && <CanvasBoard projectId={id!} pageId={activePageId} onUploadFiles={uploadFiles} />}
            </main>
          </div>
        </div>
      </div>
    </div>
  )
}

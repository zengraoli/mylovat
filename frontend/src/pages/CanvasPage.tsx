import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ChevronRight, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import Logo from '@/components/Logo'
import ChatPanel from '@/components/chat/ChatPanel'
import CanvasBoard from '@/components/canvas/CanvasBoard'
import ReferencePanel from '@/components/references/ReferencePanel'
import PageTabs from '@/components/pages/PageTabs'
import { useAgentPanelLayout } from '@/hooks/useAgentPanelLayout'
import { getCanvasClipboard, requestInternalPaste } from '@/lib/canvasClipboard'
import { isEditableTarget } from '@/lib/canvasSelection'
import { pasteSource } from '@/lib/canvasPaste'

export default function CanvasPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const load = useStore((s) => s.load)
  const connect = useStore((s) => s.connect)
  const disconnect = useStore((s) => s.disconnect)
  const project = useStore((s) => s.project)
  const activePageId = useStore((s) => s.activePageId)
  const agentRunning = useStore((s) => s.agentRunning)
  const toast = useStore((s) => s.toast)
  const panel = useAgentPanelLayout()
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
    initialSent.current = false
    load(id)
      .then(() => {
        if (cancelled) return
        connect(id)
        const initialPrompt = (location.state as any)?.initialPrompt
        const initialRefIds = ((location.state as any)?.initialRefIds || []) as string[]
        if (initialPrompt && !initialSent.current) {
          initialSent.current = true
          navigate(location.pathname, { replace: true, state: null })
          api.sendMessage(id, initialPrompt, initialRefIds, useStore.getState().activePageId || undefined).catch((error) => {
            useStore.getState().setComposerText(initialPrompt)
            useStore.getState().setChatRefs(initialRefIds)
            toast(`首句需求发送失败，已保留草稿：${error.message}`)
          })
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
      if (isEditableTarget(event.target) || document.querySelector('[data-editing="true"]')) return
      const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith('image/'))
      const text = event.clipboardData?.getData('text')?.trim() || ''
      const source = pasteSource({ hasImageFiles: files.length > 0, hasInternalSnapshot: Boolean(id && getCanvasClipboard(id)), text })
      if (source === 'files') {
        event.preventDefault()
        void uploadFiles(files)
      } else if (source === 'internal') {
        event.preventDefault()
        requestInternalPaste()
      } else if (source === 'url' && id && activePageId) {
        event.preventDefault()
        api.uploadUrl(id, text, activePageId).catch((error) => toast(error.message || '图片链接下载失败'))
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [id, activePageId, uploadFiles])

  const collapsedWidth = 40
  const asideWidth = panel.collapsed ? collapsedWidth : panel.width

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
        <Link to="/projects" aria-label="返回项目列表" title="返回项目列表" className="shrink-0 text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /></Link>
        <Logo size={22} />
        <span className="ml-2 min-w-0 truncate text-sm text-muted-foreground">{project?.name || '…'}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-dim">
          <span className={`inline-block size-1.5 rounded-full ${agentRunning ? 'bg-orange' : 'bg-primary'}`} />
          <span className="hidden sm:inline">{agentRunning ? 'Agent 工作中' : '已自动保存'}</span>
        </div>
      </header>
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {panel.narrow && !panel.collapsed && !panel.maximized && (
          <button aria-label="关闭对话抽屉" className="absolute inset-0 z-30 cursor-default bg-black/50" onClick={panel.toggleCollapsed} />
        )}
        <aside
          className={`${panel.narrow ? 'absolute inset-y-0 left-0 z-40 shadow-2xl' : 'relative shrink-0'} border-r border-border bg-panel`}
          style={{ width: panel.maximized ? '100%' : asideWidth, maxWidth: panel.narrow ? 'calc(100vw - 48px)' : undefined }}
          data-testid="agent-panel"
        >
          <div className={`${panel.collapsed ? 'hidden' : 'flex'} h-full min-w-0 flex-col`}>
            <div className="flex h-11 shrink-0 items-center border-b border-border px-4 text-sm font-medium">
              <span className="truncate">设计对话</span>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <button
                  aria-label={panel.maximized ? '还原对话区' : '最大化对话区'}
                  title={panel.maximized ? '还原对话区' : '最大化对话区'}
                  onClick={panel.toggleMaximized}
                  className="cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card hover:text-foreground"
                >
                  {panel.maximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                </button>
                <button aria-label="收起对话区" title="收起对话区" onClick={panel.toggleCollapsed} className="cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card hover:text-foreground">
                  <PanelLeftClose className="size-4" />
                </button>
              </div>
            </div>
            <ChatPanel projectId={id!} />
          </div>
          {panel.collapsed && (
            <button aria-label="展开对话区" title="展开对话区" onClick={panel.toggleCollapsed} className="flex h-full w-full cursor-pointer flex-col items-center gap-3 py-3 text-muted-foreground hover:bg-card hover:text-primary">
              <ChevronRight className="size-4" />
              <span className="text-xs [writing-mode:vertical-rl]">设计对话</span>
            </button>
          )}
        </aside>
        {!panel.collapsed && !panel.maximized && !panel.narrow && (
          <div
            role="separator"
            aria-label="调整对话区宽度"
            aria-orientation="vertical"
            data-testid="agent-panel-resizer"
            className="absolute bottom-0 top-0 z-20 w-2 cursor-col-resize after:absolute after:inset-y-0 after:left-[3px] after:w-px after:bg-border hover:after:bg-primary"
            style={{ left: panel.width - 4 }}
            onPointerDown={panel.onPointerDown}
            onPointerMove={panel.onPointerMove}
            onPointerUp={panel.onPointerUp}
            onPointerCancel={panel.onPointerCancel}
            onDoubleClick={panel.resetWidth}
          />
        )}
        <div className={`${panel.maximized ? 'hidden' : 'flex'} min-w-0 flex-1 flex-col`}>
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
              <aside className="hidden w-[300px] shrink-0 border-r border-border bg-panel lg:block">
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

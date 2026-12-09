import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Loader2, MessageSquareText, Send, Trash2, X } from 'lucide-react'
import { api } from '@/api'
import { useStore } from '@/store'
import type { CanvasItem, ImageQuality, PendingAnnotation } from '@/types'
import { Button } from '@/components/ui/button'
import CenteredFloatingPanel from './CenteredFloatingPanel'
import EraseEditor from './EraseEditor'
import {
  MAX_ANNOTATIONS, addAnnotation, annotationComments, annotationPoint, annotationsReady,
  createMarkupBlob, deleteAnnotation, drawAnnotations, moveAnnotation, type AnnotationPoint,
} from '@/lib/annotations'

interface Props {
  item: CanvasItem
  left: number
  top: number
  displayWidth: number
  displayHeight: number
  containerWidth: number
  onClose: () => void
  onToast: (text: string) => void
  onSendToConversation: (draft: PendingAnnotation) => void
}

export default function AnnotateEditor(props: Props) {
  const { item, left, top, displayWidth, displayHeight, containerWidth, onClose, onToast, onSendToConversation } = props
  const asset = item.asset!
  const [tab, setTab] = useState<'region' | 'markup'>('region')
  const [points, setPoints] = useState<AnnotationPoint[]>([])
  const [quality, setQuality] = useState<ImageQuality>('low')
  const [submitting, setSubmitting] = useState(false)
  const [localError, setLocalError] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragId = useRef<string | null>(null)
  const submitLock = useRef(false)
  const capabilities = useStore((state) => state.capabilities)
  const settings = useStore((state) => state.project?.image_settings)
  const model = capabilities?.models[settings?.model || '']
  const supportsMarkup = Boolean(model?.supports_markup)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (canvas && context && tab === 'markup') drawAnnotations(context, points, asset.width, asset.height)
  }, [points, tab, asset.width, asset.height, displayWidth, displayHeight])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitLock.current) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (tab === 'region') {
    return <EraseEditor {...props} variant="region" activeTab={tab} onTabChange={setTab} />
  }

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return annotationPoint(event.clientX, event.clientY, rect, asset.width, asset.height)
  }

  const begin = (event: PointerEvent<HTMLCanvasElement>) => {
    if (submitLock.current || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = pointFromEvent(event)
    const existing = [...points].reverse().find((candidate) => Math.hypot(candidate.x - point.x, candidate.y - point.y) <= candidate.radius)
    if (existing) {
      dragId.current = existing.id
      return
    }
    if (points.length >= MAX_ANNOTATIONS) {
      setLocalError(`一张图最多添加 ${MAX_ANNOTATIONS} 个编号`)
      return
    }
    const id = globalThis.crypto?.randomUUID?.() || `annotation-${Date.now()}-${points.length}`
    setPoints(addAnnotation(points, point.x, point.y, asset.width, asset.height, id))
    setLocalError('')
  }

  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!dragId.current || submitLock.current) return
    const point = pointFromEvent(event)
    setPoints(moveAnnotation(points, dragId.current, point.x, point.y, asset.width, asset.height))
  }

  const submit = async (kind: 'direct' | 'conversation') => {
    if (submitLock.current || !annotationsReady(points) || !supportsMarkup) return
    submitLock.current = true
    setSubmitting(true)
    setLocalError('')
    try {
      const markup = await createMarkupBlob(points, asset.width, asset.height)
      const comments = annotationComments(points)
      if (kind === 'direct') {
        await api.markupEditItem(item.id, markup, comments, quality, { model: settings?.model, complexity: settings?.complexity })
        onClose()
      } else {
        onSendToConversation({ sourceItemId: item.id, sourceAssetId: asset.id, markup, comments })
      }
    } catch (error: any) {
      setLocalError(error?.message || '标注操作失败，请重试')
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const ready = annotationsReady(points)
  return (
    <>
      <canvas
        ref={canvasRef}
        width={asset.width}
        height={asset.height}
        aria-label="点击物体添加编号，拖动编号调整位置"
        className="absolute z-30 cursor-crosshair rounded-sm"
        style={{ left, top, width: displayWidth, height: displayHeight }}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={() => { dragId.current = null }}
        onPointerCancel={() => { dragId.current = null }}
        onContextMenu={(event) => event.preventDefault()}
      />
      <CenteredFloatingPanel anchorX={left + displayWidth / 2} top={Math.max(8, top + displayHeight + 12)} containerWidth={containerWidth} className="absolute z-40 w-max">
        <div className="max-h-[min(70vh,560px)] w-[520px] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-border bg-popover p-3 text-sm shadow-2xl" onKeyDown={(event) => event.stopPropagation()}>
          <div className="mb-2 flex flex-wrap items-center gap-1">
            <div className="flex rounded-md bg-panel p-0.5">
              <button className="cursor-pointer rounded px-2 py-1 text-muted-foreground" onClick={() => setTab('region')}>涂抹选区</button>
              <button className="rounded bg-accent px-2 py-1 text-primary">圈选评论</button>
            </div>
            <span className="ml-1 text-xs text-dim">原图保持不变，编号仅写入独立透明层</span>
            <select aria-label="圈选修改质量" value={quality} disabled={submitting} onChange={(event) => setQuality(event.target.value as ImageQuality)} className="ml-auto rounded border border-border bg-card px-1.5 py-1">
              {(model?.qualities || []).map((value) => <option key={value} value={value}>{capabilities?.quality_labels[value] || value}</option>)}
            </select>
          </div>
          {!supportsMarkup && <p role="alert" className="mb-2 text-xs text-[#FFB1B1]">GPT Image 2 不支持圈选评论，请改用涂抹选区或切换 GPT Image 2.5／2.6</p>}
          <div className="space-y-1.5">
            {points.length === 0 && <p className="rounded bg-panel p-3 text-xs text-muted-foreground">在图片上点击物体添加编号，再为每个编号填写修改说明。</p>}
            {points.map((point) => (
              <div key={point.id} className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{point.number}</span>
                <input
                  aria-label={`说明 ${point.number}`}
                  value={point.instruction}
                  disabled={submitting}
                  onChange={(event) => setPoints(points.map((candidate) => candidate.id === point.id ? { ...candidate, instruction: event.target.value } : candidate))}
                  placeholder={point.number === 1 ? '例如：把花瓶改成蓝色' : '填写这个物体的修改说明'}
                  className="min-w-0 flex-1 rounded border border-border bg-panel px-2 py-1.5 outline-none placeholder:text-dim focus:border-primary"
                />
                <button aria-label={`删除编号 ${point.number}`} disabled={submitting} className="shrink-0 cursor-pointer rounded p-1.5 text-dim hover:bg-card hover:text-destructive" onClick={() => setPoints(deleteAnnotation(points, point.id))}><Trash2 className="size-3.5" /></button>
              </div>
            ))}
          </div>
          {localError && <p role="alert" className="mt-2 text-xs text-[#FFB1B1]">{localError}</p>}
          <p className="mt-2 text-xs leading-5 text-dim">圈选适合语义定位和多物体修改，不保证圈外像素完全不变；结果中不应保留圆圈或编号。</p>
          <div className="mt-3 flex flex-wrap justify-end gap-1.5">
            <Button size="sm" variant="secondary" disabled={submitting} onClick={onClose}><X />取消</Button>
            <Button size="sm" variant="secondary" disabled={!ready || !supportsMarkup || submitting} onClick={() => void submit('conversation')}><Send />发送至对话</Button>
            <Button size="sm" disabled={!ready || !supportsMarkup || submitting} onClick={() => void submit('direct')}>
              {submitting ? <Loader2 className="animate-spin" /> : <MessageSquareText />}直接修改
            </Button>
          </div>
        </div>
      </CenteredFloatingPanel>
    </>
  )
}

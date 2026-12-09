import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Eraser, Loader2, Redo2, Trash2, Undo2, X } from 'lucide-react'
import { api } from '@/api'
import type { CanvasItem, ImageQuality } from '@/types'
import { useStore } from '@/store'
import { Button } from '@/components/ui/button'
import CenteredFloatingPanel from './CenteredFloatingPanel'

export interface ErasePoint { x: number; y: number }
export interface EraseStroke { size: number; points: ErasePoint[] }

export function erasePoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, imageWidth: number, imageHeight: number): ErasePoint {
  return {
    x: Math.max(0, Math.min(imageWidth, (clientX - rect.left) * imageWidth / rect.width)),
    y: Math.max(0, Math.min(imageHeight, (clientY - rect.top) * imageHeight / rect.height)),
  }
}

interface Props {
  item: CanvasItem
  left: number
  top: number
  displayWidth: number
  displayHeight: number
  containerWidth: number
  onClose: () => void
  onToast: (text: string) => void
  variant?: 'erase' | 'region'
  activeTab?: 'region' | 'markup'
  onTabChange?: (tab: 'region' | 'markup') => void
}

function drawStroke(context: CanvasRenderingContext2D, stroke: EraseStroke) {
  if (!stroke.points.length) return
  context.lineWidth = stroke.size
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.beginPath()
  context.moveTo(stroke.points[0].x, stroke.points[0].y)
  if (stroke.points.length === 1) context.lineTo(stroke.points[0].x + 0.01, stroke.points[0].y)
  for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y)
  context.stroke()
}

export default function EraseEditor({ item, left, top, displayWidth, displayHeight, containerWidth, onClose, onToast, variant = 'erase', activeTab, onTabChange }: Props) {
  const asset = item.asset!
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const maskRef = useRef<HTMLCanvasElement | null>(null)
  const currentRef = useRef<EraseStroke | null>(null)
  const submitLock = useRef(false)
  const [strokes, setStrokes] = useState<EraseStroke[]>([])
  const [redoStrokes, setRedoStrokes] = useState<EraseStroke[]>([])
  const [current, setCurrent] = useState<EraseStroke | null>(null)
  const [brush, setBrush] = useState(Math.max(4, Math.round(Math.min(asset.width, asset.height) / 20)))
  const [quality, setQuality] = useState<ImageQuality>('low')
  const [instruction, setInstruction] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const capabilities = useStore((s) => s.capabilities)
  const project = useStore((s) => s.project)
  const settings = project?.image_settings
  const qualities = capabilities?.models[settings?.model || '']?.qualities || []
  const markupSupported = Boolean(capabilities?.models[settings?.model || '']?.supports_markup)

  if (!maskRef.current) {
    maskRef.current = document.createElement('canvas')
    maskRef.current.width = asset.width
    maskRef.current.height = asset.height
  }

  useEffect(() => {
    const canvas = canvasRef.current
    const mask = maskRef.current
    if (!canvas || !mask) return
    const display = canvas.getContext('2d')
    const maskContext = mask.getContext('2d')
    if (!display || !maskContext) return
    display.clearRect(0, 0, asset.width, asset.height)
    display.strokeStyle = 'rgba(255,80,80,0.65)'
    display.fillStyle = 'rgba(255,80,80,0.65)'
    maskContext.globalCompositeOperation = 'source-over'
    maskContext.fillStyle = '#ffffff'
    maskContext.fillRect(0, 0, asset.width, asset.height)
    maskContext.globalCompositeOperation = 'destination-out'
    maskContext.strokeStyle = '#000000'
    for (const stroke of [...strokes, ...(current ? [current] : [])]) {
      drawStroke(display, stroke)
      drawStroke(maskContext, stroke)
    }
  }, [asset.width, asset.height, strokes, current])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitLock.current) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const pointFromEvent = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return erasePoint(event.clientX, event.clientY, rect, asset.width, asset.height)
  }

  const begin = (event: PointerEvent<HTMLCanvasElement>) => {
    if (submitLock.current || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const stroke = { size: brush, points: [pointFromEvent(event)] }
    currentRef.current = stroke
    setCurrent(stroke)
    setRedoStrokes([])
  }

  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const previous = currentRef.current
    if (!previous || submitLock.current) return
    const next = { ...previous, points: [...previous.points, pointFromEvent(event)] }
    currentRef.current = next
    setCurrent(next)
  }

  const finish = () => {
    const stroke = currentRef.current
    if (!stroke) return
    currentRef.current = null
    setCurrent(null)
    setStrokes((all) => [...all, stroke])
  }

  const submit = async () => {
    if (submitLock.current || !strokes.length || !maskRef.current || (variant === 'region' && !instruction.trim())) return
    submitLock.current = true
    setSubmitting(true)
    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        maskRef.current!.toBlob((value) => value ? resolve(value) : reject(new Error('无法生成消除蒙版')), 'image/png')
      })
      if (variant === 'region') {
        await api.regionEditItem(item.id, blob, instruction.trim(), quality, { model: settings?.model, complexity: settings?.complexity })
      } else {
        await api.eraseItem(item.id, blob, quality, { model: settings?.model })
      }
      onClose()
    } catch (error: any) {
      onToast(error?.message || (variant === 'region' ? '选区修改请求失败，请重试' : '消除请求失败，请重试'))
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const controlsDisabled = submitting
  return (
    <>
      <canvas
        ref={canvasRef}
        width={asset.width}
        height={asset.height}
        aria-label={variant === 'region' ? '涂抹要修改的区域' : '涂抹要消除的区域'}
        className="absolute z-30 cursor-crosshair rounded-sm"
        style={{ left, top, width: displayWidth, height: displayHeight }}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
      <CenteredFloatingPanel anchorX={left + displayWidth / 2} top={Math.max(8, top - (variant === 'region' ? 150 : 58))} containerWidth={containerWidth}>
        <div className={`${variant === 'region' ? 'w-[520px] max-w-[calc(100vw-1rem)] flex-wrap' : 'w-max'} flex items-center gap-2 rounded-lg border border-border bg-popover p-2 text-sm shadow-xl`} onKeyDown={(event) => event.stopPropagation()}>
          {onTabChange && <div className="flex rounded-md bg-panel p-0.5">
            <button className={`cursor-pointer rounded px-2 py-1 ${activeTab === 'region' ? 'bg-accent text-primary' : 'text-muted-foreground'}`} onClick={() => onTabChange('region')}>涂抹选区</button>
            <button disabled={!markupSupported} title={markupSupported ? '圈选评论' : 'GPT Image 2 不支持圈选评论，请改用涂抹选区或切换 GPT Image 2.5／2.6'} className={`cursor-pointer rounded px-2 py-1 disabled:cursor-not-allowed disabled:opacity-40 ${activeTab === 'markup' ? 'bg-accent text-primary' : 'text-muted-foreground'}`} onClick={() => onTabChange('markup')}>圈选评论</button>
          </div>}
          <Eraser className="size-4 text-primary" />
          <label className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            笔刷
            <input aria-label="笔刷大小" type="range" min={2} max={Math.max(16, Math.round(Math.min(asset.width, asset.height) / 2))} value={brush} disabled={controlsDisabled} onChange={(event) => setBrush(Number(event.target.value))} className="w-20 accent-primary" />
          </label>
          <button title="撤销一笔" aria-label="撤销一笔" disabled={!strokes.length || controlsDisabled} className="cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card disabled:opacity-30" onClick={() => {
            const stroke = strokes[strokes.length - 1]
            setStrokes(strokes.slice(0, -1))
            setRedoStrokes([...redoStrokes, stroke])
          }}><Undo2 className="size-4" /></button>
          <button title="重做一笔" aria-label="重做一笔" disabled={!redoStrokes.length || controlsDisabled} className="cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card disabled:opacity-30" onClick={() => {
            const stroke = redoStrokes[redoStrokes.length - 1]
            setRedoStrokes(redoStrokes.slice(0, -1))
            setStrokes([...strokes, stroke])
          }}><Redo2 className="size-4" /></button>
          <button title="清空" disabled={!strokes.length || controlsDisabled} className="cursor-pointer rounded p-1.5 text-muted-foreground hover:bg-card disabled:opacity-30" onClick={() => { setStrokes([]); setRedoStrokes([]) }}><Trash2 className="size-4" /></button>
          <select aria-label={variant === 'region' ? '选区修改质量' : '消除质量'} value={quality} disabled={controlsDisabled} onChange={(event) => setQuality(event.target.value as ImageQuality)} className="rounded border border-border bg-card px-1.5 py-1 text-foreground">
            {qualities.map((value) => <option key={value} value={value}>{capabilities?.quality_labels[value] || value}</option>)}
          </select>
          {variant === 'region' && <input
            aria-label="想怎么改"
            value={instruction}
            disabled={controlsDisabled}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="想怎么改？例如：把花瓶改成蓝色"
            className="min-w-0 flex-1 rounded border border-border bg-panel px-2 py-1.5 text-foreground outline-none placeholder:text-dim focus:border-primary"
          />}
          <Button size="sm" variant="secondary" disabled={controlsDisabled} onClick={onClose}><X />取消</Button>
          <Button size="sm" disabled={!strokes.length || (variant === 'region' && !instruction.trim()) || controlsDisabled} onClick={submit}>
            {submitting ? <Loader2 className="animate-spin" /> : <Eraser />}{variant === 'region' ? '生成新图' : '消除为新图'}
          </Button>
        </div>
      </CenteredFloatingPanel>
    </>
  )
}

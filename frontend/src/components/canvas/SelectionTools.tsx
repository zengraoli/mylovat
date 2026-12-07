import { useState } from 'react'
import {
  Check,
  Copy,
  Crop,
  Download,
  Expand,
  FlipHorizontal2,
  FlipVertical2,
  Loader2,
  RotateCcw,
  RotateCw,
  Scissors,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react'
import { api } from '@/api'
import type { CanvasItem } from '@/types'
import { RATIOS } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type EditMode = 'quick' | 'expand' | 'crop' | 'transform' | null

interface Props {
  item: CanvasItem
  fontSize: number
  mode: EditMode
  onMode: (mode: EditMode) => void
  onSame: () => void
  onToast: (text: string, type?: 'error' | 'success') => void
  cropRect: { x: number; y: number; w: number; h: number }
  onCropRect: (r: { x: number; y: number; w: number; h: number }) => void
  onCropApply: () => void
  busy: boolean
  setBusy: (b: boolean) => void
}

export default function SelectionTools({ item, fontSize, mode, onMode, onSame, onToast, cropRect, onCropRect, onCropApply, busy, setBusy }: Props) {
  const [instruction, setInstruction] = useState('')
  const [ratio, setRatio] = useState('3:2')

  const run = async (fn: () => Promise<any>) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      onMode(null)
    } catch (e: any) {
      onToast(e.message)
    } finally {
      setBusy(false)
    }
  }

  const tools = [
    { key: 'quick', label: '快捷编辑', icon: Wand2 },
    { key: 'expand', label: '扩图改比例', icon: Expand },
    { key: 'remove_bg', label: '去背景', icon: Scissors },
    { key: 'crop', label: '裁剪', icon: Crop },
    { key: 'transform', label: '翻转旋转', icon: FlipHorizontal2 },
  ] as const

  return (
    <div className="flex w-max flex-col items-center gap-1.5" onKeyDown={(e) => e.stopPropagation()}>
      <div className="flex w-max items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-xl" style={{ fontSize }}>
        {tools.map((t) => (
          <button
            key={t.key}
            title={t.label}
            className={`flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-2 py-1.5 ${
              mode === t.key ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-card hover:text-foreground'
            }`}
            onClick={() => {
              if (t.key === 'remove_bg') {
                run(() => api.editItem(item.id, { tool: 'remove_bg' }))
              } else {
                onMode(mode === t.key ? null : t.key)
              }
            }}
          >
            <t.icon className="size-3.5" />
            <span className="hidden xl:inline">{t.label}</span>
          </button>
        ))}
        <div className="mx-1 h-4 w-px bg-border" />
        <button title="画同款" className="cursor-pointer rounded px-2 py-1.5 text-muted-foreground hover:bg-card hover:text-foreground" onClick={onSame}>
          <Copy className="size-3.5" />
        </button>
        <button
          title="下载原图"
          className="cursor-pointer rounded px-2 py-1.5 text-muted-foreground hover:bg-card hover:text-foreground"
          onClick={() => item.asset && window.open(item.asset.download_url, '_blank')}
        >
          <Download className="size-3.5" />
        </button>
      </div>

      {mode === 'quick' && (
        <div className="flex w-[360px] items-center gap-1.5 rounded-lg border border-border bg-popover p-2 shadow-xl">
          <Input
            autoFocus
            placeholder="一句话改图，例如：把背景换成夜晚"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && instruction.trim() && run(() => api.editItem(item.id, { tool: 'quick', instruction: instruction.trim() }))}
          />
          <Button size="sm" disabled={!instruction.trim() || busy} onClick={() => run(() => api.editItem(item.id, { tool: 'quick', instruction: instruction.trim() }))}>
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
          </Button>
        </div>
      )}

      {mode === 'expand' && (
        <div className="w-[360px] rounded-lg border border-border bg-popover p-3 shadow-xl">
          <p className="mb-2 text-sm text-muted-foreground">选择新比例，画面向外补全，原图不变</p>
          <div className="mb-2 grid grid-cols-4 gap-1">
            {RATIOS.filter((r) => r !== 'auto').map((r) => (
              <button
                key={r}
                className={`cursor-pointer rounded px-1 py-1.5 text-sm ${ratio === r ? 'bg-accent text-primary' : 'bg-card text-muted-foreground'}`}
                onClick={() => setRatio(r)}
              >
                {r}
              </button>
            ))}
          </div>
          <Button size="sm" className="w-full" disabled={busy} onClick={() => run(() => api.editItem(item.id, { tool: 'expand', ratio, instruction }))}>
            {busy ? <Loader2 className="animate-spin" /> : <Expand />} 开始扩图
          </Button>
        </div>
      )}

      {mode === 'transform' && (
        <div className="flex items-center gap-1 rounded-lg border border-border bg-popover p-1.5 shadow-xl">
          <Button variant="ghost" size="sm" onClick={() => run(() => api.transformItem(item.id, { op: 'flip_h' }))}>
            <FlipHorizontal2 /> 水平翻转
          </Button>
          <Button variant="ghost" size="sm" onClick={() => run(() => api.transformItem(item.id, { op: 'flip_v' }))}>
            <FlipVertical2 /> 垂直翻转
          </Button>
          <Button variant="ghost" size="sm" onClick={() => run(() => api.transformItem(item.id, { op: 'rotate_cw' }))}>
            <RotateCw /> 旋转90°
          </Button>
          <Button variant="ghost" size="sm" onClick={() => run(() => api.transformItem(item.id, { op: 'rotate_ccw' }))}>
            <RotateCcw /> 反向90°
          </Button>
        </div>
      )}

      {mode === 'crop' && (
        <div className="w-[360px] rounded-lg border border-border bg-popover p-3 shadow-xl">
          <p className="mb-2 text-sm text-muted-foreground">拖动图片上的裁剪框，或直接填尺寸（像素）</p>
          <div className="mb-2 grid grid-cols-4 gap-1.5">
            {(['x', 'y', 'w', 'h'] as const).map((k) => (
              <label key={k} className="text-sm text-muted-foreground">
                {{ x: 'X', y: 'Y', w: '宽', h: '高' }[k]}
                <Input
                  type="number"
                  className="mt-0.5"
                  value={Math.round(cropRect[k])}
                  onChange={(e) => onCropRect({ ...cropRect, [k]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          <div className="mb-2 flex gap-1">
            {[
              { label: '1:1', f: () => ({ ...cropRect, h: cropRect.w }) },
              { label: '16:9', f: () => ({ ...cropRect, h: (cropRect.w * 9) / 16 }) },
              { label: '3:4', f: () => ({ ...cropRect, h: (cropRect.w * 4) / 3 }) },
            ].map((p) => (
              <button key={p.label} className="cursor-pointer rounded bg-card px-2 py-1 text-sm text-muted-foreground" onClick={() => onCropRect(p.f())}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" className="flex-1" onClick={() => onMode(null)}>
              <X /> 取消
            </Button>
            <Button size="sm" className="flex-1" onClick={onCropApply}>
              <Check /> 裁剪为新图
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

import { useRef, useState } from 'react'
import {
  Check,
  Copy,
  Crop,
  Download,
  Eraser,
  Expand,
  FlipHorizontal2,
  FlipVertical2,
  Loader2,
  MoreHorizontal,
  Palette,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  ScanSearch,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react'
import { api } from '@/api'
import type { CanvasItem } from '@/types'
import { defaultImageSettings, useStore } from '@/store'
import { profileFor } from '@/lib/imageSettings'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DEFAULT_ADJUST, type AdjustSettings } from '@/lib/imageAdjust'
import EnhancePanel from './EnhancePanel'

export type EditMode = 'quick' | 'expand' | 'enhance' | 'erase' | 'annotate' | 'crop' | 'adjust' | 'transform' | null

interface Props {
  item: CanvasItem
  fontSize: number
  mode: EditMode
  onMode: (mode: EditMode) => void
  onSame: () => void
  onAddReference: () => void
  onTransform: (op: 'flip_h' | 'flip_v' | 'rotate_cw' | 'rotate_ccw') => Promise<void>
  onToast: (text: string, type?: 'error' | 'success') => void
  cropRect: { x: number; y: number; w: number; h: number }
  onCropRect: (r: { x: number; y: number; w: number; h: number }) => void
  onCropApply: () => void
  busy: boolean
  setBusy: (b: boolean) => void
  adjust: AdjustSettings
  onAdjust: (settings: AdjustSettings) => void
}

export default function SelectionTools({ item, fontSize, mode, onMode, onSame, onAddReference, onTransform, onToast, cropRect, onCropRect, onCropApply, busy, setBusy, adjust, onAdjust }: Props) {
  const [instruction, setInstruction] = useState('')
  const [ratio, setRatio] = useState('3:2')
  const capabilities = useStore((s) => s.capabilities)
  const project = useStore((s) => s.project)
  const projectSettings = project?.image_settings || defaultImageSettings(capabilities)
  const ratios = Object.keys(profileFor(capabilities, projectSettings.model)?.ratios || {})
  const running = useRef(false)

  const run = async (fn: () => Promise<any>) => {
    if (busy || running.current || item.locked) return
    running.current = true
    setBusy(true)
    try {
      await fn()
      onMode(null)
    } catch (e: any) {
      onToast(e.message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const mainTools = [
    { key: 'quick', label: '快捷编辑', icon: Wand2 },
    { key: 'annotate', label: '标定修改', icon: ScanSearch },
    { key: 'enhance', label: '变清晰', icon: Sparkles },
    { key: 'remove_bg', label: '去背景', icon: Scissors },
  ] as const

  const moreTools = [
    { key: 'expand', label: '扩图改比例', icon: Expand },
    { key: 'erase', label: '智能消除', icon: Eraser },
    { key: 'crop', label: '裁剪', icon: Crop },
    { key: 'adjust', label: '调色', icon: Palette },
    { key: 'transform', label: '翻转与旋转', icon: FlipHorizontal2 },
  ] as const

  return (
    <div className="flex w-max flex-col items-center gap-1.5" onKeyDown={(e) => {
      e.stopPropagation()
      if (e.key === 'Escape') { onAdjust(DEFAULT_ADJUST); onMode(null) }
    }}>
      <div className="flex w-max items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-xl" style={{ fontSize }}>
        {mainTools.map((tool) => (
          <button
            key={tool.key}
            title={item.locked ? '图片已锁定，请先解锁' : tool.key === 'enhance' ? '选择模型高清或本地快速放大' : tool.label}
            disabled={busy || item.locked}
            className={`flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-2 py-1.5 disabled:opacity-40 ${
              mode === tool.key ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-card hover:text-foreground'
            }`}
            onClick={() => {
              if (tool.key === 'remove_bg') run(() => api.editItem(item.id, { tool: 'remove_bg' }))
              else onMode(mode === tool.key ? null : tool.key)
            }}
          >
            <tool.icon className="size-3.5" />
            <span className="hidden xl:inline">{tool.label}</span>
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button title={item.locked ? '图片已锁定，请先解锁' : '更多图片工具'} disabled={busy || item.locked} className="flex shrink-0 cursor-pointer items-center whitespace-nowrap rounded px-2 py-1.5 text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-40">
              <MoreHorizontal className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {moreTools.map((tool) => (
              <DropdownMenuItem key={tool.key} onSelect={() => onMode(tool.key)}>
                <tool.icon className="size-3.5" />{tool.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <button title="加入下一次对话参考" aria-label="加入参考" className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-2 py-1.5 text-primary hover:bg-accent" onClick={onAddReference}>
          <Plus className="size-3.5" /><span className="hidden xl:inline">参考</span>
        </button>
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

      {mode === 'enhance' && (
        <EnhancePanel item={item} capabilities={capabilities} projectSettings={projectSettings} busy={busy} onRun={run} onClose={() => onMode(null)} />
      )}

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
            {ratios.map((r) => (
              <button
                key={r}
                className={`cursor-pointer rounded px-1 py-1.5 text-sm ${ratio === r ? 'bg-accent text-primary' : 'bg-card text-muted-foreground'}`}
                onClick={() => setRatio(r)}
              >
                {r}
              </button>
            ))}
          </div>
          <Button size="sm" className="w-full" disabled={busy || !ratios.length} onClick={() => run(() => api.editItem(item.id, {
            tool: 'expand', ratio, size: profileFor(capabilities, projectSettings.model)?.ratios[ratio]?.[0], instruction,
          }))}>
            {busy ? <Loader2 className="animate-spin" /> : <Expand />} 开始扩图
          </Button>
        </div>
      )}

      {mode === 'transform' && (
        <div className="flex items-center gap-1 rounded-lg border border-border bg-popover p-1.5 shadow-xl">
          <Button variant="ghost" size="sm" onClick={() => run(() => onTransform('flip_h'))}>
            <FlipHorizontal2 /> 水平翻转
          </Button>
          <Button variant="ghost" size="sm" onClick={() => run(() => onTransform('flip_v'))}>
            <FlipVertical2 /> 垂直翻转
          </Button>
          <Button variant="ghost" size="sm" onClick={() => run(() => onTransform('rotate_cw'))}>
            <RotateCw /> 旋转90°
          </Button>
          <Button variant="ghost" size="sm" onClick={() => run(() => onTransform('rotate_ccw'))}>
            <RotateCcw /> 反向90°
          </Button>
        </div>
      )}

      {mode === 'adjust' && (
        <div className="w-[340px] rounded-lg border border-border bg-popover p-3 shadow-xl">
          <p className="mb-3 text-xs text-muted-foreground">即时预览为近似效果，新图由本地 Pillow 处理，不调用模型。</p>
          {([
            { key: 'brightness', label: '亮度', min: 50, max: 150, value: adjust.brightness * 100 },
            { key: 'contrast', label: '对比度', min: 50, max: 150, value: adjust.contrast * 100 },
            { key: 'saturation', label: '饱和度', min: 50, max: 150, value: adjust.saturation * 100 },
            { key: 'temperature', label: '色温', min: -100, max: 100, value: adjust.temperature },
          ] as const).map((control) => (
            <label key={control.key} className="mb-2 block text-sm text-muted-foreground">
              <span className="mb-1 flex justify-between"><span>{control.label}</span><span>{Math.round(control.value)}{control.key === 'temperature' ? '' : '%'}</span></span>
              <input
                aria-label={control.label}
                type="range"
                min={control.min}
                max={control.max}
                step={1}
                value={control.value}
                disabled={busy}
                className="w-full accent-primary"
                onChange={(event) => {
                  const value = Number(event.currentTarget.value)
                  onAdjust({ ...adjust, [control.key]: control.key === 'temperature' ? value : value / 100 })
                }}
              />
            </label>
          ))}
          <div className="mt-3 flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => onAdjust(DEFAULT_ADJUST)}>重置</Button>
            <Button type="button" variant="secondary" size="sm" className="flex-1" disabled={busy} onClick={() => { onAdjust(DEFAULT_ADJUST); onMode(null) }}>取消</Button>
            <Button type="button" size="sm" className="flex-1" disabled={busy} onClick={() => run(() => api.transformItem(item.id, { op: 'adjust', ...adjust }))}>
              {busy ? <Loader2 className="animate-spin" /> : <Check />}应用为新图
            </Button>
          </div>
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

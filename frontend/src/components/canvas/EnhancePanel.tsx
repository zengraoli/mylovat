import { useState } from 'react'
import { Loader2, Sparkles, Wand2, X } from 'lucide-react'
import { api } from '@/api'
import type { CanvasItem, ImageCapabilities, ImageSettings } from '@/types'
import { defaultEnhanceTarget, settingsForModel } from '@/lib/imageSettings'
import { Button } from '@/components/ui/button'
import ImageSettingsControls from '@/components/ImageSettingsControls'
import CostHint from '@/components/CostHint'

interface Props {
  item: CanvasItem
  capabilities: ImageCapabilities | null
  projectSettings: ImageSettings
  busy: boolean
  onRun: (fn: () => Promise<any>) => void
  onClose: () => void
}

export default function EnhancePanel({ item, capabilities, projectSettings, busy, onRun, onClose }: Props) {
  const asset = item.asset!
  const initialTarget = defaultEnhanceTarget(asset.width, asset.height, projectSettings, capabilities)
  const [settings, setSettings] = useState<ImageSettings>({
    ...projectSettings,
    quality: 'high',
    complexity: capabilities?.models[projectSettings.model]?.complexities.length ? 'low' : null,
    size: initialTarget.size,
    ratio: 'custom',
  })
  const [notice, setNotice] = useState(initialTarget.notice)
  const [sizeError, setSizeError] = useState<string | null>(null)

  const update = (patch: Partial<ImageSettings>) => {
    setSettings((current) => {
      let next = { ...current, ...patch }
      if (patch.model && capabilities) {
        next = { ...settingsForModel(current, patch.model, capabilities).settings, quality: 'high' }
        if (current.complexity === null || !capabilities.models[patch.model]?.complexities.length) {
          next.complexity = capabilities.models[patch.model]?.complexities.length ? 'low' : null
        }
        const target = defaultEnhanceTarget(asset.width, asset.height, next, capabilities)
        if (next.size === initialTarget.size || !next.size) {
          next.size = target.size
          setNotice(target.notice)
        }
      }
      return next
    })
  }

  return (
    <div className="w-[390px] max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-3 shadow-xl" onKeyDown={(event) => event.stopPropagation()}>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-medium">变清晰</span>
        <button aria-label="关闭变清晰" disabled={busy} className="cursor-pointer text-muted-foreground" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div className="mb-3 rounded-lg border border-primary/30 bg-panel2 p-3">
        <p className="mb-1 flex items-center gap-1.5 text-sm font-medium text-primary"><Sparkles className="size-4" />模型高清（推荐）</p>
        <p className="mb-3 text-xs leading-5 text-muted-foreground">调用模型并产生费用，可能补充细节，也可能改变文字、人脸、材质或失焦区域。原图保留，结果作为右侧新图。</p>
        <ImageSettingsControls settings={settings} capabilities={capabilities} onChange={update} sizeError={sizeError} onSizeError={setSizeError} idPrefix="enhance" />
        {notice && <p className="mt-2 text-xs leading-5 text-[#F6C177]">{notice}</p>}
        <p className="mt-2 text-xs text-muted-foreground">目标尺寸：<strong>{settings.size === 'auto' ? '未明确' : settings.size.replace('x', '×')}</strong>，本次仅 1 张</p>
        <div className="my-3"><CostHint settings={settings} n={1} operation="enhance_model" mode="enhance" /></div>
        <Button size="sm" className="w-full whitespace-nowrap" disabled={busy || Boolean(sizeError) || settings.size === 'auto' || !capabilities} onClick={() => onRun(() => api.editItem(item.id, {
          tool: 'enhance_model', model: settings.model, size: settings.size,
          quality: settings.quality, complexity: settings.complexity,
        }))}>{busy ? <Loader2 className="animate-spin" /> : <Sparkles />}生成高清新图</Button>
      </div>
      <div className="rounded-lg border border-border p-3">
        <p className="mb-1 flex items-center gap-1.5 text-sm font-medium"><Wand2 className="size-4" />本地快速放大</p>
        <p className="mb-3 text-xs leading-5 text-muted-foreground">本地免费处理，不调用模型；2×放大与适度锐化，不恢复或新增真实细节。原图不变。</p>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" size="sm" className="flex-1" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="button" variant="secondary" size="sm" className="flex-1 whitespace-nowrap" disabled={busy} onClick={() => onRun(() => api.transformItem(item.id, { op: 'enhance' }))}>本地放大为新图</Button>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import type { ImageCapabilities, ImageSettings } from '@/types'
import { isExperimentalSize, parseDimensions, profileFor, ratioKeyForSize, settingsForModel, validateImageSize } from '@/lib/imageSettings'
import { Input } from '@/components/ui/input'

interface Props {
  settings: ImageSettings
  capabilities: ImageCapabilities | null
  onChange: (patch: Partial<ImageSettings>) => void
  n?: number
  onCountChange?: (n: number) => void
  sizeError?: string | null
  onSizeError?: (message: string | null) => void
  idPrefix?: string
}

export default function ImageSettingsControls({ settings, capabilities, onChange, n, onCountChange, sizeError, onSizeError, idPrefix = 'image' }: Props) {
  const model = capabilities?.models[settings.model]
  const profile = profileFor(capabilities, settings.model)
  const [ratioOverride, setRatioOverride] = useState<string | null>(null)
  const ratio = ratioOverride || ratioKeyForSize(settings.size, profile)
  const initial = parseDimensions(settings.size) || [1024, 1024]
  const [widthText, setWidthText] = useState(String(initial[0]))
  const [heightText, setHeightText] = useState(String(initial[1]))
  const [locked, setLocked] = useState(true)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    const dimensions = parseDimensions(settings.size)
    if (dimensions) {
      setWidthText(String(dimensions[0]))
      setHeightText(String(dimensions[1]))
    }
    setLocalError(null)
  }, [settings.size])

  const setError = (message: string | null) => {
    setLocalError(message)
    onSizeError?.(message)
  }

  const editDimensions = (nextWidth: string, nextHeight: string) => {
    setWidthText(nextWidth)
    setHeightText(nextHeight)
    const size = `${nextWidth}x${nextHeight}`
    const error = validateImageSize(size, profile)
    setError(error)
    if (!error) onChange({ size, ratio: 'custom' })
  }

  const error = localError || sizeError
  return (
    <div className="space-y-3">
      <label className="block text-xs text-muted-foreground" htmlFor={`${idPrefix}-model`}>模型</label>
      <select
        id={`${idPrefix}-model`}
        aria-label="图像模型"
        className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground"
        value={settings.model}
        disabled={!capabilities}
        onChange={(event) => {
          if (!capabilities) return
          onChange(settingsForModel(settings, event.target.value, capabilities).settings)
          setError(null)
        }}
      >
        {['2.6', '2.5', '2'].map((family) => (
          <optgroup key={family} label={family === '2' ? '旧版' : `GPT Image ${family}`}>
            {Object.entries(capabilities?.models || {}).filter(([id]) => family === '2' ? id === 'gpt-image-2' : id.startsWith(`gpt-image-${family}-`)).map(([id, item]) => (
              <option key={id} value={id}>{item.label}{item.status === 'deprecated' ? '（已弃用）' : ''}</option>
            ))}
          </optgroup>
        ))}
      </select>
      {model?.description && <p className="-mt-2 text-xs text-dim">{model.description}</p>}

      <div>
        <p className="mb-1.5 text-xs text-muted-foreground">质量</p>
        <div className="grid grid-cols-3 gap-1">
          {(model?.qualities || []).map((quality) => (
            <button
              key={quality}
              type="button"
              aria-label={`质量-${capabilities?.quality_labels[quality] || quality}`}
              className={`cursor-pointer rounded px-2 py-1.5 text-sm whitespace-nowrap ${settings.quality === quality ? 'bg-accent text-primary' : 'bg-card text-muted-foreground'}`}
              onClick={() => onChange({ quality })}
            >{capabilities?.quality_labels[quality] || quality}</button>
          ))}
        </div>
      </div>

      {Boolean(model?.complexities.length) && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">复杂度 <span className="text-dim">低适合局部修改，高适合复杂构图</span></p>
          <div className="grid grid-cols-3 gap-1">
            {model!.complexities.map((complexity) => (
              <button
                key={complexity}
                type="button"
                className={`cursor-pointer rounded px-2 py-1.5 text-sm ${settings.complexity === complexity ? 'bg-accent text-primary' : 'bg-card text-muted-foreground'}`}
                onClick={() => onChange({ complexity })}
              >{capabilities?.complexity_labels[complexity] || complexity}</button>
            ))}
          </div>
        </div>
      )}

      <div>
        <label className="mb-1.5 block text-xs text-muted-foreground" htmlFor={`${idPrefix}-ratio`}>比例</label>
        <select
          id={`${idPrefix}-ratio`}
          aria-label="生成比例"
          className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm"
          value={ratio}
          onChange={(event) => {
            const value = event.target.value
            setError(null)
            if (value === 'auto') {
              setRatioOverride(null)
              onChange({ ratio: 'auto', size: 'auto' })
            } else if (value === 'custom') {
              setRatioOverride('custom')
              onChange({ ratio: 'custom' })
            } else {
              setRatioOverride(null)
              onChange({ ratio: value, size: profile?.ratios[value]?.[0] || 'auto' })
            }
          }}
        >
          <option value="auto">自动</option>
          {Object.keys(profile?.ratios || {}).map((value) => <option key={value} value={value}>{value}</option>)}
          <option value="custom">自定义</option>
        </select>
      </div>

      {ratio !== 'custom' && ratio !== 'auto' && (
        <div>
          <label className="mb-1.5 block text-xs text-muted-foreground" htmlFor={`${idPrefix}-size`}>尺寸（真实像素）</label>
          <select
            id={`${idPrefix}-size`}
            aria-label="生成尺寸"
            className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm"
            value={settings.size}
            onChange={(event) => onChange({ size: event.target.value, ratio })}
          >
            {(profile?.ratios[ratio] || []).map((size) => {
              const [w, h] = parseDimensions(size) || [0, 0]
              return <option key={size} value={size}>{w}×{h}</option>
            })}
          </select>
        </div>
      )}

      {ratio === 'auto' && <p className="text-xs text-dim">自动尺寸先使用方形占位框，结果返回后按实际宽高显示。</p>}

      {ratio === 'custom' && (
        <div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-muted-foreground">宽 W
              <Input aria-label="自定义宽" inputMode="numeric" value={widthText} onChange={(event) => {
                const nextWidth = event.target.value
                let nextHeight = heightText
                const previous = parseDimensions(settings.size)
                const width = Number(nextWidth)
                if (locked && previous && /^\d+$/.test(nextWidth) && width > 0) {
                  nextHeight = String(Math.max(16, Math.round((width * previous[1] / previous[0] / 16)) * 16))
                }
                editDimensions(nextWidth, nextHeight)
              }} onBlur={() => setError(validateImageSize(`${widthText}x${heightText}`, profile))} />
            </label>
            <label className="text-xs text-muted-foreground">高 H
              <Input aria-label="自定义高" inputMode="numeric" value={heightText} onChange={(event) => {
                const nextHeight = event.target.value
                let nextWidth = widthText
                const previous = parseDimensions(settings.size)
                const height = Number(nextHeight)
                if (locked && previous && /^\d+$/.test(nextHeight) && height > 0) {
                  nextWidth = String(Math.max(16, Math.round((height * previous[0] / previous[1] / 16)) * 16))
                }
                editDimensions(nextWidth, nextHeight)
              }} onBlur={() => setError(validateImageSize(`${widthText}x${heightText}`, profile))} />
            </label>
          </div>
          <label className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={locked} onChange={(event) => setLocked(event.target.checked)} /> 锁定当前比例
          </label>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-[#FFB1B1]">{error}</p>}
      {isExperimentalSize(settings, capabilities) && <p className="text-xs text-[#F6C177]">实验性高分辨率：2.5 模型高于 2560×1440 时可能不稳定</p>}

      {onCountChange && n !== undefined && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">数量（一次最多 {capabilities?.max_count || 4} 张）</p>
          <div className="grid grid-cols-4 gap-1">
            {Array.from({ length: capabilities?.max_count || 4 }, (_, index) => index + 1).map((count) => (
              <button key={count} type="button" aria-label={`数量-${count}`} className={`cursor-pointer rounded px-2 py-1.5 text-sm ${n === count ? 'bg-accent text-primary' : 'bg-card text-muted-foreground'}`} onClick={() => onCountChange(count)}>{count}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

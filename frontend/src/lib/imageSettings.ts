import type { ImageCapabilities, ImageModel, ImageSettings, SizeProfile } from '@/types'

export const EMPTY_IMAGE_SETTINGS: ImageSettings = {
  model: '', quality: 'auto', complexity: null, ratio: 'auto', size: 'auto',
}

export function modelFor(capabilities: ImageCapabilities | null, modelId: string): ImageModel | null {
  return capabilities?.models[modelId] || null
}

export function profileFor(capabilities: ImageCapabilities | null, modelId: string): SizeProfile | null {
  const model = modelFor(capabilities, modelId)
  return model ? capabilities?.size_profiles[model.size_profile] || null : null
}

export function parseDimensions(size: string): [number, number] | null {
  if (size === 'auto') return null
  const match = /^([0-9]+)x([0-9]+)$/.exec(size)
  return match ? [Number(match[1]), Number(match[2])] : null
}

export function validateImageSize(size: string, profile: SizeProfile | null): string | null {
  if (size === 'auto') return null
  if (!profile) return '模型能力尚未加载，暂时无法校验尺寸'
  const dimensions = parseDimensions(size)
  if (!dimensions) return '尺寸格式无效，请输入整数宽x高，例如 1536x864'
  const [width, height] = dimensions
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return '宽和高必须是有效整数'
  if (width % profile.multiple || height % profile.multiple) return `宽和高都必须是 ${profile.multiple} 的倍数`
  if (Math.max(width, height) > profile.max_edge) return `宽和高都不能超过 ${profile.max_edge} 像素`
  const pixels = width * height
  if (pixels < profile.min_pixels) return `总像素不能少于 ${profile.min_pixels.toLocaleString('zh-CN')}`
  if (pixels > profile.max_pixels) return `总像素不能超过 ${profile.max_pixels.toLocaleString('zh-CN')}`
  if (Math.max(width, height) * 3 > Math.min(width, height) * 9) return '宽高比例必须在 1:3 到 3:1 之间'
  return null
}

export function placeholderDimensions(size: string): [number, number] {
  return parseDimensions(size) || [1024, 1024]
}

export function ratioKeyForSize(size: string, profile: SizeProfile | null): string {
  if (size === 'auto') return 'auto'
  if (!profile) return 'custom'
  for (const [ratio, sizes] of Object.entries(profile.ratios)) {
    if (sizes.includes(size)) return ratio
  }
  return 'custom'
}

export function settingsForModel(current: ImageSettings, modelId: string, capabilities: ImageCapabilities): { settings: ImageSettings; qualityReset: boolean } {
  const model = modelFor(capabilities, modelId)
  if (!model) return { settings: current, qualityReset: false }
  const qualityReset = !model.qualities.includes(current.quality)
  const complexity = model.complexities.length
    ? (current.complexity && model.complexities.includes(current.complexity) ? current.complexity : model.api_default_complexity)
    : null
  return {
    settings: { ...current, model: modelId, quality: qualityReset ? 'auto' : current.quality, complexity },
    qualityReset,
  }
}

export function isExperimentalSize(settings: ImageSettings, capabilities: ImageCapabilities | null): boolean {
  const profile = profileFor(capabilities, settings.model)
  const threshold = profile?.experimental_above[settings.model]
  const dimensions = parseDimensions(settings.size)
  return Boolean(threshold && dimensions && dimensions[0] * dimensions[1] > threshold[0] * threshold[1])
}

export function defaultEnhanceTarget(width: number, height: number, settings: ImageSettings, capabilities: ImageCapabilities | null): { size: string; notice: string | null } {
  const profile = profileFor(capabilities, settings.model)
  const doubled = `${width * 2}x${height * 2}`
  if (!validateImageSize(doubled, profile)) return { size: doubled, notice: null }
  if (!profile || width <= 0 || height <= 0) return { size: doubled, notice: '原图 2 倍尺寸不合法，请手动输入合法宽高' }
  if (Math.max(width, height) * 3 > Math.min(width, height) * 9) {
    return { size: doubled, notice: '原图比例超出模型支持的 1:3～3:1，请手动选择合法尺寸' }
  }
  const maxScale = Math.min(profile.max_edge / width, profile.max_edge / height, Math.sqrt(profile.max_pixels / (width * height)))
  const minScale = Math.sqrt(profile.min_pixels / (width * height))
  const scale = 2 > maxScale ? maxScale : 2 < minScale ? minScale : 2
  const desiredWidth = width * scale
  const desiredHeight = height * scale
  let best: { size: string; distance: number; pixels: number } | null = null
  const baseW = Math.round(desiredWidth / profile.multiple) * profile.multiple
  const baseH = Math.round(desiredHeight / profile.multiple) * profile.multiple
  for (let xOffset = -4; xOffset <= 4; xOffset += 1) {
    for (let yOffset = -4; yOffset <= 4; yOffset += 1) {
      const w = baseW + xOffset * profile.multiple
      const h = baseH + yOffset * profile.multiple
      const size = `${w}x${h}`
      if (validateImageSize(size, profile)) continue
      const distance = Math.abs(w - desiredWidth) + Math.abs(h - desiredHeight)
      if (!best || distance < best.distance || (distance === best.distance && w * h > best.pixels)) {
        best = { size, distance, pixels: w * h }
      }
    }
  }
  return {
    size: best?.size || doubled,
    notice: 2 > maxScale ? `原图 2 倍超出限制，已提供最大附近合法尺寸 ${best?.size || doubled}，请确认后再生成` : '原图 2 倍不符合尺寸限制，请确认合法目标尺寸',
  }
}

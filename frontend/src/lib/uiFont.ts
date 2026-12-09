export type UiFontSize = 'small' | 'standard' | 'large'

export const UI_FONT_STORAGE_KEY = 'mylovart:ui-font-size'
export const UI_FONT_PIXELS: Record<UiFontSize, number> = { small: 14, standard: 16, large: 18 }

export function normalizeUiFontSize(value: unknown): UiFontSize {
  return value === 'small' || value === 'large' || value === 'standard' ? value : 'standard'
}

export function readUiFontSize(storage?: Pick<Storage, 'getItem'>): UiFontSize {
  try {
    return normalizeUiFontSize((storage || window.localStorage).getItem(UI_FONT_STORAGE_KEY))
  } catch {
    return 'standard'
  }
}

export function applyUiFontSize(value: unknown): UiFontSize {
  const size = normalizeUiFontSize(value)
  document.documentElement.style.fontSize = `${UI_FONT_PIXELS[size]}px`
  document.documentElement.dataset.uiFont = size
  return size
}

export function saveUiFontSize(value: UiFontSize): UiFontSize {
  const size = applyUiFontSize(value)
  try { window.localStorage.setItem(UI_FONT_STORAGE_KEY, size) } catch {}
  return size
}

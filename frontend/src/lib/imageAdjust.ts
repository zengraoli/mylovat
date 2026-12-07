export interface AdjustSettings {
  brightness: number
  contrast: number
  saturation: number
  temperature: number
}

export const DEFAULT_ADJUST: AdjustSettings = {
  brightness: 1,
  contrast: 1,
  saturation: 1,
  temperature: 0,
}

export const IMAGE_URL_PATTERN = /^https?:\/\/\S+\.(png|jpe?g|webp|gif|bmp)(\?\S*)?$/i

export function pasteSource(input: { hasImageFiles: boolean; hasInternalSnapshot: boolean; text: string }) {
  if (input.hasImageFiles) return 'files' as const
  if (input.hasInternalSnapshot) return 'internal' as const
  if (IMAGE_URL_PATTERN.test(input.text.trim())) return 'url' as const
  return null
}

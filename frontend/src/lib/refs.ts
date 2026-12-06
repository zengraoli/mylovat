export function mergeRefIds(current: string[], added: string[]): string[] {
  return Array.from(new Set([...current, ...added]))
}

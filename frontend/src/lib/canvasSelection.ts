import type { CanvasItem } from '@/types'

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export function normalizeMarquee(start: Point, current: Point): Rect {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    width: Math.abs(current.x - start.x),
    height: Math.abs(current.y - start.y),
  }
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
}

export function idsInMarquee(items: CanvasItem[], rect: Rect): string[] {
  return items
    .filter((item) => item.status === 'ready' && item.asset && !item.hidden && rectsIntersect(item, rect))
    .map((item) => item.id)
}

export function expandSelectionForGroups(items: CanvasItem[], ids: string[], includeHidden = false): string[] {
  const expanded = new Set(ids)
  const groups = new Set(
    items.filter((item) => expanded.has(item.id) && item.group_id).map((item) => item.group_id),
  )
  for (const item of items) {
    if (item.status === 'ready' && item.asset && (includeHidden || !item.hidden) && item.group_id && groups.has(item.group_id)) expanded.add(item.id)
  }
  const result = Array.from(new Set(ids))
  for (const item of items) {
    if (expanded.has(item.id) && !result.includes(item.id)) result.push(item.id)
  }
  return result
}

export function selectionForImageDrag(items: CanvasItem[], selectedIds: string[], itemId: string): string[] {
  return expandSelectionForGroups(items, selectedIds.includes(itemId) ? selectedIds : [itemId], true)
}

export function canMoveSelection(items: CanvasItem[], ids: string[]): boolean {
  const selected = itemsInSelectionOrder(items, ids)
  return selected.length > 0 && selected.length === new Set(ids).size && selected.every((item) => !item.locked && !item.hidden)
}

export function itemsInSelectionOrder(items: CanvasItem[], ids: string[]): CanvasItem[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return ids.flatMap((id) => {
    const item = byId.get(id)
    return item?.status === 'ready' ? [item] : []
  })
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.matches('input, textarea, select') || target.isContentEditable || Boolean(target.closest('[contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"]'))
}

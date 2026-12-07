import type { Rect } from './canvasSelection'

export interface LayoutItem extends Rect {
  id: string
  z?: number
}

export type Alignment = 'left' | 'horizontal-center' | 'right' | 'top' | 'vertical-center' | 'bottom'
export type Distribution = 'horizontal' | 'vertical'

export interface PositionChange {
  id: string
  x: number
  y: number
}

export function selectionBounds(items: LayoutItem[]): Rect | null {
  if (!items.length) return null
  const minX = Math.min(...items.map((item) => item.x))
  const minY = Math.min(...items.map((item) => item.y))
  const maxX = Math.max(...items.map((item) => item.x + item.width))
  const maxY = Math.max(...items.map((item) => item.y + item.height))
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function alignItems(items: LayoutItem[], alignment: Alignment): PositionChange[] {
  const bounds = selectionBounds(items)
  if (!bounds || items.length < 2) return []
  const maxX = bounds.x + bounds.width
  const maxY = bounds.y + bounds.height
  return items.map((item) => {
    let x = item.x
    let y = item.y
    if (alignment === 'left') x = bounds.x
    if (alignment === 'horizontal-center') x = bounds.x + (bounds.width - item.width) / 2
    if (alignment === 'right') x = maxX - item.width
    if (alignment === 'top') y = bounds.y
    if (alignment === 'vertical-center') y = bounds.y + (bounds.height - item.height) / 2
    if (alignment === 'bottom') y = maxY - item.height
    return { id: item.id, x, y }
  })
}

export function distributeItems(items: LayoutItem[], distribution: Distribution): PositionChange[] {
  if (items.length < 3) return []
  const horizontal = distribution === 'horizontal'
  const sorted = [...items].sort((a, b) => {
    const position = (horizontal ? a.x - b.x : a.y - b.y) || (a.z || 0) - (b.z || 0)
    return position || a.id.localeCompare(b.id)
  })
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const span = horizontal ? last.x + last.width - first.x : last.y + last.height - first.y
  const occupied = sorted.reduce((sum, item) => sum + (horizontal ? item.width : item.height), 0)
  const gap = (span - occupied) / (sorted.length - 1)
  let cursor = horizontal ? first.x + first.width : first.y + first.height
  const positions = new Map<string, PositionChange>([[first.id, { id: first.id, x: first.x, y: first.y }]])
  for (const item of sorted.slice(1, -1)) {
    cursor += gap
    positions.set(item.id, horizontal ? { id: item.id, x: cursor, y: item.y } : { id: item.id, x: item.x, y: cursor })
    cursor += horizontal ? item.width : item.height
  }
  positions.set(last.id, { id: last.id, x: last.x, y: last.y })
  return items.map((item) => positions.get(item.id)!)
}

export function tidyItems(items: LayoutItem[], gap = 40): PositionChange[] {
  const bounds = selectionBounds(items)
  if (!bounds || !items.length) return []
  const columns = Math.ceil(Math.sqrt(items.length))
  const columnWidths = Array.from({ length: columns }, (_, column) =>
    Math.max(...items.filter((_, index) => index % columns === column).map((item) => item.width)),
  )
  const rowCount = Math.ceil(items.length / columns)
  const rowHeights = Array.from({ length: rowCount }, (_, row) =>
    Math.max(...items.slice(row * columns, (row + 1) * columns).map((item) => item.height)),
  )
  const columnX = columnWidths.map((_, column) => bounds.x + columnWidths.slice(0, column).reduce((sum, width) => sum + width + gap, 0))
  const rowY = rowHeights.map((_, row) => bounds.y + rowHeights.slice(0, row).reduce((sum, height) => sum + height + gap, 0))
  return items.map((item, index) => ({
    id: item.id,
    x: columnX[index % columns],
    y: rowY[Math.floor(index / columns)],
  }))
}

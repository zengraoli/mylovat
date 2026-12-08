import type { CanvasItem } from '@/types'
import { selectionBounds } from './canvasLayout'

export interface CanvasClipboardSnapshot {
  projectId: string
  sourcePageId: string
  copiedAt: number
  items: Array<{
    assetId: string
    name: string
    width: number
    height: number
    relativeX: number
    relativeY: number
    groupKey: string | null
  }>
  bounds: { x: number; y: number; width: number; height: number }
}

let snapshot: CanvasClipboardSnapshot | null = null
let pasteCount = 0

export function copyCanvasItems(projectId: string, sourcePageId: string, items: CanvasItem[]): CanvasClipboardSnapshot | null {
  const ready = items.filter((item) => item.status === 'ready' && item.asset_id)
  const bounds = selectionBounds(ready)
  if (!ready.length || !bounds) return null
  const groups = new Map<string, string>()
  snapshot = {
    projectId,
    sourcePageId,
    copiedAt: Date.now(),
    bounds,
    items: ready.map((item) => {
      if (item.group_id && !groups.has(item.group_id)) groups.set(item.group_id, `g${groups.size + 1}`)
      return {
        assetId: item.asset_id!,
        name: item.name,
        width: item.width,
        height: item.height,
        relativeX: item.x - bounds.x,
        relativeY: item.y - bounds.y,
        groupKey: item.group_id ? groups.get(item.group_id)! : null,
      }
    }),
  }
  pasteCount = 0
  return snapshot
}

export function getCanvasClipboard(projectId?: string): CanvasClipboardSnapshot | null {
  return snapshot && (!projectId || snapshot.projectId === projectId) ? snapshot : null
}

export function clearCanvasClipboard() {
  snapshot = null
  pasteCount = 0
}

export function keyboardPastePlacement(projectId: string): { anchor: { x: number; y: number }; placement: 'offset' } | null {
  const current = getCanvasClipboard(projectId)
  if (!current) return null
  pasteCount += 1
  return { anchor: { x: current.bounds.x + pasteCount * 40, y: current.bounds.y + pasteCount * 40 }, placement: 'offset' }
}

export function clipboardPayload(snapshot: CanvasClipboardSnapshot) {
  return snapshot.items.map((item) => ({
    asset_id: item.assetId,
    name: item.name,
    width: item.width,
    height: item.height,
    relative_x: item.relativeX,
    relative_y: item.relativeY,
    group_key: item.groupKey,
  }))
}

export function requestInternalPaste() {
  window.dispatchEvent(new CustomEvent('mylovart:canvas-paste'))
}

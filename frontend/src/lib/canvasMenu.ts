import type { CanvasItem } from '@/types'
import { expandSelectionForGroups } from './canvasSelection'

export function selectionForContextMenu(items: CanvasItem[], selectedIds: string[], item: CanvasItem): string[] {
  if (item.hidden) return [item.id]
  return selectedIds.includes(item.id) ? expandSelectionForGroups(items, selectedIds) : expandSelectionForGroups(items, [item.id])
}

export interface SelectionCapabilities {
  readyAssetIds: string[]
  visibleReadyAssetIds: string[]
  hasLocked: boolean
  hasHidden: boolean
  canCopy: boolean
  canCut: boolean
  canDuplicate: boolean
  canMutate: boolean
  canReorder: boolean
  canGroup: boolean
  canUngroup: boolean
  canMerge: boolean
  canExport: boolean
  canSend: boolean
}

export function selectionCapabilities(items: CanvasItem[]): SelectionCapabilities {
  const ready = items.filter((item) => item.status === 'ready' && item.asset_id)
  const visible = ready.filter((item) => !item.hidden)
  const hasLocked = items.some((item) => item.locked)
  const hasHidden = items.some((item) => item.hidden)
  const groups = new Set(visible.map((item) => item.group_id).filter(Boolean))
  const completeGroup = visible.length > 1 && groups.size === 1 && visible.every((item) => item.group_id === [...groups][0])
  return {
    readyAssetIds: ready.map((item) => item.asset_id!),
    visibleReadyAssetIds: visible.map((item) => item.asset_id!),
    hasLocked,
    hasHidden,
    canCopy: ready.length > 0,
    canCut: ready.length > 0 && !hasLocked,
    canDuplicate: ready.length > 0,
    canMutate: visible.length > 0 && !hasLocked && !hasHidden,
    canReorder: visible.length > 0 && !hasLocked && !hasHidden,
    canGroup: visible.length >= 2 && !hasLocked && !hasHidden && !completeGroup,
    canUngroup: completeGroup && !hasLocked && !hasHidden,
    canMerge: visible.length >= 2 && !hasLocked && !hasHidden,
    canExport: visible.length > 0,
    canSend: ready.length > 0,
  }
}

export function mutationReason(capabilities: SelectionCapabilities, minimum = 1): string {
  if (capabilities.hasLocked) return '请先解锁所选图片'
  if (capabilities.hasHidden) return '隐藏图片不参与此操作，请先显示'
  return `至少选择 ${minimum} 张可见图片`
}

export function clampMenuPosition(
  point: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
) {
  return {
    x: Math.max(margin, Math.min(point.x, viewport.width - size.width - margin)),
    y: Math.max(margin, Math.min(point.y, viewport.height - size.height - margin)),
  }
}

export type CanvasCommand =
  | 'copy' | 'cut' | 'paste' | 'duplicate'
  | 'move_up' | 'move_down' | 'bring_to_front' | 'send_to_back'
  | 'group' | 'ungroup' | 'tidy' | 'merge'
  | 'toggle-hidden' | 'toggle-locked' | 'delete'

export function commandForShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): CanvasCommand | null {
  const key = event.key.toLowerCase()
  const mod = event.ctrlKey || event.metaKey
  if (mod && event.shiftKey && key === 'g') return 'ungroup'
  if (mod && event.shiftKey && key === 'h') return 'toggle-hidden'
  if (mod && event.shiftKey && key === 'l') return 'toggle-locked'
  if (mod && key === 'c') return 'copy'
  if (mod && key === 'x') return 'cut'
  if (mod && key === 'v') return 'paste'
  if (mod && key === 'd') return 'duplicate'
  if (mod && key === ']') return 'move_up'
  if (mod && key === '[') return 'move_down'
  if (mod && key === 'g') return 'group'
  if (mod && key === 'e') return 'merge'
  if (!mod && event.shiftKey && key === 'a') return 'tidy'
  if (!mod && key === ']') return 'bring_to_front'
  if (!mod && key === '[') return 'send_to_back'
  if (!mod && (key === 'delete' || key === 'backspace')) return 'delete'
  return null
}

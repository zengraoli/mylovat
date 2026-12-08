import { api } from './api'
import type { CanvasItem } from './types'

export interface Change {
  id: string
  before: CanvasItem | null
  after: CanvasItem | null
}

export interface HistoryEntry {
  label: string
  changes: Change[]
}

export function snapshot(item: CanvasItem): CanvasItem {
  return JSON.parse(JSON.stringify(item))
}

async function apply(item: CanvasItem | null, previous: CanvasItem | null): Promise<void> {
  if (item && !previous) {
    // 撤销删除 / 重做新建：按原 id 恢复
    await api.restoreItem(item.project_id, item)
  } else if (!item && previous) {
    await api.deleteItem(previous.id)
  } else if (item && previous) {
    await api.updateItem(item.id, {
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      z: item.z,
      group_id: item.group_id,
      hidden: item.hidden,
      locked: item.locked,
      name: item.name,
    })
  }
}

export async function applyEntry(entry: HistoryEntry, direction: 'after' | 'before') {
  const ordered = direction === 'after' ? entry.changes : [...entry.changes].reverse()
  const updates = ordered.filter((change) => direction === 'after' ? change.after && change.before : change.before && change.after)
  if (updates.length) {
    const pageId = (updates[0].before || updates[0].after)!.page_id
    await api.batchUpdateItems(pageId, updates.map((change) => {
      const item = (direction === 'after' ? change.after : change.before)!
      return { id: item.id, x: item.x, y: item.y, width: item.width, height: item.height, z: item.z, group_id: item.group_id, hidden: item.hidden, locked: item.locked, name: item.name }
    }))
  }
  for (const change of ordered) {
    const item = direction === 'after' ? change.after : change.before
    const previous = direction === 'after' ? change.before : change.after
    if (item && previous) continue
    await apply(item, previous)
  }
}

export class HistoryStack {
  past: HistoryEntry[] = []
  future: HistoryEntry[] = []

  push(entry: HistoryEntry) {
    this.past.push(entry)
    if (this.past.length > 100) this.past.shift()
    this.future = []
  }

  async undo(): Promise<HistoryEntry | null> {
    const entry = this.past.pop()
    if (!entry) return null
    try {
      await applyEntry(entry, 'before')
      this.future.push(entry)
      return entry
    } catch (error) {
      this.past.push(entry)
      throw error
    }
  }

  async redo(): Promise<HistoryEntry | null> {
    const entry = this.future.pop()
    if (!entry) return null
    try {
      await applyEntry(entry, 'after')
      this.past.push(entry)
      return entry
    } catch (error) {
      this.future.push(entry)
      throw error
    }
  }
}

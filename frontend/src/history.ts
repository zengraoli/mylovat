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
      name: item.name,
    })
  }
}

export async function applyEntry(entry: HistoryEntry, direction: 'after' | 'before') {
  for (const c of entry.changes) {
    if (direction === 'after') await apply(c.after, c.before)
    else await apply(c.before, c.after)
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
    await applyEntry(entry, 'before')
    this.future.push(entry)
    return entry
  }

  async redo(): Promise<HistoryEntry | null> {
    const entry = this.future.pop()
    if (!entry) return null
    await applyEntry(entry, 'after')
    this.past.push(entry)
    return entry
  }
}

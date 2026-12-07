import { api } from '@/api'
import { useStore } from '@/store'
import type { CanvasItem } from '@/types'

export async function ungroupSelectedItems(pageId: string, selected: CanvasItem[]) {
  const groupId = selected[0]?.group_id
  if (!groupId) return
  const result = await api.ungroup(pageId, groupId)
  const afterById = new Map(result.items.map((item) => [item.id, item]))
  const changes = selected.flatMap((item) => {
    const after = afterById.get(item.id)
    return after ? [{ id: item.id, before: item, after }] : []
  })
  result.items.forEach((item) => useStore.getState().upsertItem(item))
  useStore.getState().record('解除编组', changes)
}

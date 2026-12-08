import { beforeEach, describe, expect, it } from 'vitest'
import type { CanvasItem } from '@/types'
import { clearCanvasClipboard, copyCanvasItems, getCanvasClipboard, keyboardPastePlacement } from './canvasClipboard'
import { pasteSource } from './canvasPaste'

function item(id: string, x: number, y: number, groupId: string | null = null): CanvasItem {
  return {
    id, project_id: 'p1', page_id: 'page1', asset_id: `asset-${id}`, name: id, x, y,
    width: 100, height: 80, z: 0, group_id: groupId, hidden: false, locked: id === 'a',
    status: 'ready', error: null, payload: {},
  }
}

describe('画布内部剪贴板与粘贴优先级', () => {
  beforeEach(clearCanvasClipboard)

  it('保留相对位置和编组映射，不复制资产且绑定项目', () => {
    const snapshot = copyCanvasItems('p1', 'page1', [item('a', 10, 20, 'old'), item('b', 150, 60, 'old')])!
    expect(snapshot.items.map((entry) => [entry.relativeX, entry.relativeY])).toEqual([[0, 0], [140, 40]])
    expect(snapshot.items[0].groupKey).toBe(snapshot.items[1].groupKey)
    expect(snapshot.items[0].assetId).toBe('asset-a')
    expect(getCanvasClipboard('p2')).toBeNull()
    expect(keyboardPastePlacement('p1')?.anchor).toEqual({ x: 50, y: 60 })
    expect(keyboardPastePlacement('p1')?.anchor).toEqual({ x: 90, y: 100 })
    copyCanvasItems('p1', 'page1', [item('a', 10, 20)])
    expect(keyboardPastePlacement('p1')?.anchor).toEqual({ x: 50, y: 60 })
  })

  it('文件优先于内部快照，内部快照优先于 URL，空内容不处理', () => {
    const url = 'https://example.com/image.png'
    expect(pasteSource({ hasImageFiles: true, hasInternalSnapshot: true, text: url })).toBe('files')
    expect(pasteSource({ hasImageFiles: false, hasInternalSnapshot: true, text: url })).toBe('internal')
    expect(pasteSource({ hasImageFiles: false, hasInternalSnapshot: false, text: url })).toBe('url')
    expect(pasteSource({ hasImageFiles: false, hasInternalSnapshot: false, text: '普通文本' })).toBeNull()
  })
})

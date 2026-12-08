import { describe, expect, it } from 'vitest'
import type { CanvasItem } from '@/types'
import { clampMenuPosition, commandForShortcut, mutationReason, selectionCapabilities, selectionForContextMenu } from './canvasMenu'

function item(id: string, overrides: Partial<CanvasItem> = {}): CanvasItem {
  return {
    id, project_id: 'p', page_id: 'page', asset_id: `asset-${id}`, name: id, x: 0, y: 0,
    width: 100, height: 100, z: 0, group_id: null, hidden: false, locked: false,
    status: 'ready', error: null, payload: {}, asset: { id: `asset-${id}` } as CanvasItem['asset'], ...overrides,
  }
}

describe('画布右键菜单', () => {
  it('右键未选项单选，多选内部保留并展开编组，隐藏占位只选自己', () => {
    const a = item('a', { group_id: 'g' })
    const b = item('b', { group_id: 'g' })
    const c = item('c')
    const hidden = item('h', { hidden: true, group_id: 'g' })
    expect(selectionForContextMenu([a, b, c], ['c'], a)).toEqual(['a', 'b'])
    expect(selectionForContextMenu([a, b, c], ['a', 'c'], a)).toEqual(['a', 'c', 'b'])
    expect(selectionForContextMenu([a, b, hidden], ['a', 'b'], hidden)).toEqual(['h'])
  })

  it('集中计算锁定、隐藏、ready 和多图 ZIP 能力及原因', () => {
    const locked = selectionCapabilities([item('a', { locked: true }), item('b')])
    expect(locked.canCopy).toBe(true)
    expect(locked.canDuplicate).toBe(true)
    expect(locked.canCut).toBe(false)
    expect(locked.canMerge).toBe(false)
    expect(mutationReason(locked, 2)).toContain('解锁')
    const hidden = selectionCapabilities([item('a', { hidden: true }), item('b')])
    expect(hidden.readyAssetIds).toEqual(['asset-a', 'asset-b'])
    expect(hidden.visibleReadyAssetIds).toEqual(['asset-b'])
    expect(hidden.canMerge).toBe(false)
    const generating = selectionCapabilities([item('a'), item('b', { status: 'generating', asset_id: null })])
    expect(generating.canMerge).toBe(false)
    expect(selectionCapabilities([item('a'), item('b')]).canExport).toBe(true)
  })

  it.each([
    [{ x: 0, y: 0 }],
    [{ x: 2000, y: 0 }],
    [{ x: 0, y: 1000 }],
    [{ x: 2000, y: 1000 }],
  ])('菜单在视口边缘保持 8px 边距', (point) => {
    const result = clampMenuPosition(point, { width: 256, height: 500 }, { width: 1200, height: 800 })
    expect(result.x).toBeGreaterThanOrEqual(8)
    expect(result.y).toBeGreaterThanOrEqual(8)
    expect(result.x + 256).toBeLessThanOrEqual(1192)
    expect(result.y + 500).toBeLessThanOrEqual(792)
  })

  it('快捷键映射区分逐层、顶底、编组和输入修饰键', () => {
    expect(commandForShortcut({ key: ']', ctrlKey: true, metaKey: false, shiftKey: false })).toBe('move_up')
    expect(commandForShortcut({ key: ']', ctrlKey: false, metaKey: false, shiftKey: false })).toBe('bring_to_front')
    expect(commandForShortcut({ key: 'G', ctrlKey: true, metaKey: false, shiftKey: true })).toBe('ungroup')
    expect(commandForShortcut({ key: 'A', ctrlKey: false, metaKey: false, shiftKey: true })).toBe('tidy')
    expect(commandForShortcut({ key: 'A', ctrlKey: true, metaKey: false, shiftKey: false })).toBeNull()
    expect(commandForShortcut({ key: 'H', ctrlKey: true, metaKey: false, shiftKey: true })).toBe('toggle-hidden')
  })
})

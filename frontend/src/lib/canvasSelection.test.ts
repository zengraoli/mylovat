import { describe, expect, it } from 'vitest'
import { canMoveSelection, expandSelectionForGroups, idsInMarquee, isEditableTarget, normalizeMarquee, rectsIntersect, selectionForImageDrag } from './canvasSelection'
import type { CanvasItem } from '@/types'

function item(id: string, x: number, y: number, groupId: string | null = null, status: CanvasItem['status'] = 'ready'): CanvasItem {
  return {
    id, project_id: 'p', page_id: 'page', asset_id: `asset-${id}`, name: id,
    x, y, width: 100, height: 80, z: 1, group_id: groupId, hidden: false, locked: false, status, error: null, payload: {},
    asset: { id: `asset-${id}` } as CanvasItem['asset'],
  }
}

describe('画布框选', () => {
  it.each([
    [{ x: 0, y: 0 }, { x: 20, y: 30 }],
    [{ x: 20, y: 30 }, { x: 0, y: 0 }],
    [{ x: 0, y: 30 }, { x: 20, y: 0 }],
    [{ x: 20, y: 0 }, { x: 0, y: 30 }],
  ])('四个方向都归一化为正宽高', (start, current) => {
    expect(normalizeMarquee(start, current)).toEqual({ x: 0, y: 0, width: 20, height: 30 })
  })

  it('相交即选中，边缘接触也算相交', () => {
    const target = { x: 10, y: 10, width: 20, height: 20 }
    expect(rectsIntersect(target, { x: 30, y: 20, width: 5, height: 5 })).toBe(true)
    expect(rectsIntersect(target, { x: 31, y: 20, width: 5, height: 5 })).toBe(false)
  })

  it('只返回有资产的 ready 图片，并做编组闭包', () => {
    const items = [
      item('a', 0, 0, 'g1'), item('b', 500, 0, 'g1'), item('c', 10, 10),
      item('generating', 0, 0, null, 'generating'),
    ]
    const picked = idsInMarquee(items, { x: 0, y: 0, width: 50, height: 50 })
    expect(picked).toEqual(['a', 'c'])
    expect(expandSelectionForGroups(items, picked)).toEqual(['a', 'c', 'b'])
    expect(expandSelectionForGroups(items, ['c'])).toEqual(['c'])
  })

  it('普通框选排除隐藏图片，但锁定图片仍可选中以便解锁', () => {
    const visibleLocked = { ...item('locked', 0, 0), locked: true }
    const hidden = { ...item('hidden', 0, 0), hidden: true }
    expect(idsInMarquee([visibleLocked, hidden], { x: 0, y: 0, width: 50, height: 50 })).toEqual(['locked'])
  })

  it('混合多选包含锁定图时，拖动未锁定图也会阻止整个选择', () => {
    const unlocked = item('unlocked', 0, 0)
    const locked = { ...item('locked', 200, 0), locked: true }
    const items = [unlocked, locked]
    const ids = selectionForImageDrag(items, items.map((entry) => entry.id), unlocked.id)
    expect(ids).toEqual(['unlocked', 'locked'])
    expect(canMoveSelection(items, ids)).toBe(false)
    expect(canMoveSelection(items, [unlocked.id])).toBe(true)
  })

  it('编组内含锁定组员时，拖动未锁定组员会检查完整编组闭包', () => {
    const unlocked = item('unlocked', 0, 0, 'group')
    const locked = { ...item('locked', 200, 0, 'group'), locked: true }
    const outsider = item('outsider', 500, 0)
    const items = [unlocked, locked, outsider]
    const ids = selectionForImageDrag(items, [], unlocked.id)
    expect(ids).toEqual(['unlocked', 'locked'])
    expect(canMoveSelection(items, ids)).toBe(false)
  })

  it('输入区域和打开的弹层不触发画布快捷键', () => {
    const input = document.createElement('input')
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const button = document.createElement('button')
    menu.appendChild(button)
    expect(isEditableTarget(input)).toBe(true)
    expect(isEditableTarget(button)).toBe(true)
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', '')
    const child = document.createElement('span')
    editable.appendChild(child)
    expect(isEditableTarget(child)).toBe(true)
    expect(isEditableTarget(document.createElement('div'))).toBe(false)
  })
})

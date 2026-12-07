import { describe, expect, it } from 'vitest'
import { expandSelectionForGroups, idsInMarquee, isEditableTarget, normalizeMarquee, rectsIntersect } from './canvasSelection'
import type { CanvasItem } from '@/types'

function item(id: string, x: number, y: number, groupId: string | null = null, status: CanvasItem['status'] = 'ready'): CanvasItem {
  return {
    id, project_id: 'p', page_id: 'page', asset_id: `asset-${id}`, name: id,
    x, y, width: 100, height: 80, z: 1, group_id: groupId, status, error: null, payload: {},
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

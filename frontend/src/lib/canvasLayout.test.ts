import { describe, expect, it } from 'vitest'
import { alignItems, distributeItems, selectionBounds, tidyItems, type LayoutItem } from './canvasLayout'
import { expandSelectionForGroups, itemsInSelectionOrder } from './canvasSelection'
import type { CanvasItem } from '@/types'

function item(id: string, x: number, y: number, width: number, height: number, z = 0): LayoutItem {
  return { id, x, y, width, height, z }
}

describe('多图布局', () => {
  it('空输入安全，包围盒覆盖不同尺寸', () => {
    expect(selectionBounds([])).toBeNull()
    expect(tidyItems([])).toEqual([])
    expect(selectionBounds([item('a', -20, 10, 100, 50), item('b', 150, -30, 40, 80)])).toEqual({ x: -20, y: -30, width: 210, height: 90 })
  })

  it('两张不同尺寸图片支持六种对齐', () => {
    const items = [item('a', 0, 0, 100, 40), item('b', 200, 100, 60, 100)]
    expect(alignItems(items, 'left').map((change) => change.x)).toEqual([0, 0])
    expect(alignItems(items, 'horizontal-center').map((change) => change.x)).toEqual([80, 100])
    expect(alignItems(items, 'right').map((change) => change.x)).toEqual([160, 200])
    expect(alignItems(items, 'top').map((change) => change.y)).toEqual([0, 0])
    expect(alignItems(items, 'vertical-center').map((change) => change.y)).toEqual([80, 50])
    expect(alignItems(items, 'bottom').map((change) => change.y)).toEqual([160, 100])
  })

  it('水平分布保持首尾不动并计算真实空白', () => {
    const items = [item('b', 100, 0, 20, 10), item('a', 0, 0, 40, 10), item('c', 300, 0, 60, 10)]
    const result = distributeItems(items, 'horizontal')
    expect(result.find((change) => change.id === 'a')!.x).toBe(0)
    expect(result.find((change) => change.id === 'b')!.x).toBe(160)
    expect(result.find((change) => change.id === 'c')!.x).toBe(300)
    const gaps = [160 - 40, 300 - 180]
    expect(gaps[0]).toBe(gaps[1])
  })

  it('垂直分布允许重叠产生负间距', () => {
    const items = [item('a', 0, 0, 10, 100), item('b', 0, 10, 10, 100), item('c', 0, 120, 10, 100)]
    const result = distributeItems(items, 'vertical')
    const a = result.find((change) => change.id === 'a')!
    const b = result.find((change) => change.id === 'b')!
    const c = result.find((change) => change.id === 'c')!
    expect(b.y).toBe(60)
    expect(b.y - (a.y + 100)).toBe(c.y - (b.y + 100))
    expect(b.y - (a.y + 100)).toBeLessThan(0)
  })

  it('相同位置按 z 和 ID 保持稳定顺序', () => {
    const items = [item('b', 0, 0, 10, 10, 2), item('a', 0, 0, 10, 10, 2), item('first', -100, 0, 10, 10)]
    const result = distributeItems(items, 'horizontal')
    expect(result.find((change) => change.id === 'a')!.x).toBeLessThan(result.find((change) => change.id === 'b')!.x)
    expect(result.find((change) => change.id === 'first')!.x).toBe(-100)
  })

  it('六张图按三列两行整理，列宽和行高取最大值', () => {
    const items = [
      item('1', 50, 80, 20, 10), item('2', 100, 100, 40, 30), item('3', 150, 100, 30, 20),
      item('4', 300, 200, 50, 60), item('5', 400, 200, 20, 20), item('6', 500, 200, 40, 40),
    ]
    const result = tidyItems(items)
    expect(result.map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 50, y: 80 }, { x: 140, y: 80 }, { x: 220, y: 80 },
      { x: 50, y: 150 }, { x: 140, y: 150 }, { x: 220, y: 150 },
    ])
    expect(items[0].x).toBe(50)
  })

  it('依次选择 C、A、B 后按 C、A、B 整理，包围盒不变', () => {
    const canvasItems = (['A', 'B', 'C'] as const).map((id, index) => ({
      id, project_id: 'p', page_id: 'page', asset_id: id, name: id,
      x: index * 200, y: 0, width: 100, height: 100, z: index + 1,
      group_id: null, status: 'ready', error: null, payload: {}, asset: { id },
    })) as CanvasItem[]
    let selectedIds: string[] = []
    for (const id of ['C', 'A', 'B']) selectedIds = expandSelectionForGroups(canvasItems, [...selectedIds, id])
    const selected = itemsInSelectionOrder(canvasItems, selectedIds)
    expect(selected.map((item) => item.id)).toEqual(['C', 'A', 'B'])
    expect(selectionBounds(selected)).toEqual({ x: 0, y: 0, width: 500, height: 100 })
    expect(tidyItems(selected)).toEqual([
      { id: 'C', x: 0, y: 0 },
      { id: 'A', x: 140, y: 0 },
      { id: 'B', x: 0, y: 140 },
    ])
  })

  it('两张图按两列整理，不缩放也不居中', () => {
    expect(tidyItems([item('a', -10, -20, 20, 100), item('b', 30, 0, 60, 20)])).toEqual([
      { id: 'a', x: -10, y: -20 }, { id: 'b', x: 50, y: -20 },
    ])
  })
})

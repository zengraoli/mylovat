import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryStack } from './history'
import type { CanvasItem } from './types'

vi.mock('./api', () => ({
  api: {
    restoreItem: vi.fn().mockResolvedValue({}),
    deleteItem: vi.fn().mockResolvedValue({}),
    updateItem: vi.fn().mockResolvedValue({}),
    batchUpdateItems: vi.fn().mockResolvedValue({ items: [] }),
  },
}))

import { api } from './api'

function item(id: string, x = 0): CanvasItem {
  return {
    id,
    project_id: 'p1',
    page_id: 'page1',
    asset_id: 'a1',
    name: '图',
    x,
    y: 0,
    width: 100,
    height: 100,
    z: 1,
    group_id: null,
    status: 'ready',
    error: null,
    payload: {},
  } as CanvasItem
}

describe('HistoryStack', () => {
  beforeEach(() => vi.clearAllMocks())

  it('移动后撤销恢复原位置，重做再移动', async () => {
    const stack = new HistoryStack()
    const before = item('i1', 0)
    const after = item('i1', 200)
    stack.push({ label: '移动', changes: [{ id: 'i1', before, after }] })

    await stack.undo()
    expect(api.batchUpdateItems).toHaveBeenCalledWith('page1', [expect.objectContaining({ id: 'i1', x: 0 })])

    await stack.redo()
    expect(api.batchUpdateItems).toHaveBeenCalledWith('page1', [expect.objectContaining({ id: 'i1', x: 200 })])
  })

  it('删除后撤销按原 id 恢复', async () => {
    const stack = new HistoryStack()
    const target = item('i1')
    stack.push({ label: '删除', changes: [{ id: 'i1', before: target, after: null }] })

    await stack.undo()
    expect(api.restoreItem).toHaveBeenCalledWith('p1', target)

    await stack.redo()
    expect(api.deleteItem).toHaveBeenCalledWith('i1')
  })

  it('新建后撤销是删除', async () => {
    const stack = new HistoryStack()
    const created = item('i2')
    stack.push({ label: '复制', changes: [{ id: 'i2', before: null, after: created }] })

    await stack.undo()
    expect(api.deleteItem).toHaveBeenCalledWith('i2')

    await stack.redo()
    expect(api.restoreItem).toHaveBeenCalledWith('p1', created)
  })

  it('新操作清空 redo 栈', async () => {
    const stack = new HistoryStack()
    stack.push({ label: '移动', changes: [{ id: 'i1', before: item('i1', 0), after: item('i1', 100) }] })
    await stack.undo()
    stack.push({ label: '移动', changes: [{ id: 'i1', before: item('i1', 0), after: item('i1', 300) }] })
    expect(await stack.redo()).toBeNull()
  })

  it('编组更新携带 group_id 且一批更新只调用一次', async () => {
    const stack = new HistoryStack()
    const before = { ...item('i1'), group_id: null }
    const after = { ...item('i1'), group_id: 'g1' }
    stack.push({ label: '创建编组', changes: [{ id: 'i1', before, after }] })
    await stack.undo()
    expect(api.batchUpdateItems).toHaveBeenCalledWith('page1', [expect.objectContaining({ id: 'i1', group_id: null })])
    await stack.redo()
    expect(api.batchUpdateItems).toHaveBeenLastCalledWith('page1', [expect.objectContaining({ id: 'i1', group_id: 'g1' })])
  })

  it('合并撤销先删新图再恢复原图，重做恢复原 ID', async () => {
    const stack = new HistoryStack()
    const first = { ...item('i1'), group_id: 'g1' }
    const second = { ...item('i2'), group_id: 'g1' }
    const merged = item('merged', 50)
    stack.push({ label: '合并图层', changes: [
      { id: 'i1', before: first, after: null },
      { id: 'i2', before: second, after: null },
      { id: 'merged', before: null, after: merged },
    ] })
    await stack.undo()
    expect(vi.mocked(api.deleteItem).mock.calls.map((call) => call[0])).toEqual(['merged'])
    expect(vi.mocked(api.restoreItem).mock.calls.map((call) => call[1].id)).toEqual(['i2', 'i1'])
    expect(vi.mocked(api.restoreItem).mock.calls[1][1].group_id).toBe('g1')
    await stack.redo()
    expect(vi.mocked(api.deleteItem).mock.calls.map((call) => call[0])).toEqual(['merged', 'i1', 'i2'])
    expect(vi.mocked(api.restoreItem).mock.calls[2][1].id).toBe('merged')
  })

  it('显隐与锁定在同一复合历史中撤销和重做', async () => {
    const stack = new HistoryStack()
    const before = { ...item('i1'), hidden: false, locked: false }
    const hidden = { ...item('i1'), hidden: true }
    const locked = { ...item('i1'), hidden: true, locked: true }
    stack.push({ label: '隐藏并锁定', changes: [{ id: 'i1', before, after: locked }] })
    await stack.undo()
    expect(api.batchUpdateItems).toHaveBeenCalledWith('page1', [expect.objectContaining({ hidden: false, locked: false })])
    await stack.redo()
    expect(api.batchUpdateItems).toHaveBeenLastCalledWith('page1', [expect.objectContaining({ hidden: true, locked: true })])
    stack.push({ label: '显隐', changes: [{ id: 'i1', before, after: hidden }] })
    expect(stack.past.length).toBe(2)
  })

  it('多选操作作为一条历史', async () => {
    const stack = new HistoryStack()
    stack.push({
      label: '删除',
      changes: [
        { id: 'i1', before: item('i1'), after: null },
        { id: 'i2', before: item('i2'), after: null },
      ],
    })
    await stack.undo()
    expect(api.restoreItem).toHaveBeenCalledTimes(2)
    expect(stack.past.length).toBe(0)
  })
})

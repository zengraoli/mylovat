import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryStack } from './history'
import type { CanvasItem } from './types'

vi.mock('./api', () => ({
  api: {
    restoreItem: vi.fn().mockResolvedValue({}),
    deleteItem: vi.fn().mockResolvedValue({}),
    updateItem: vi.fn().mockResolvedValue({}),
  },
}))

import { api } from './api'

function item(id: string, x = 0): CanvasItem {
  return {
    id,
    project_id: 'p1',
    asset_id: 'a1',
    name: '图',
    x,
    y: 0,
    width: 100,
    height: 100,
    z: 1,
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
    expect(api.updateItem).toHaveBeenCalledWith('i1', expect.objectContaining({ x: 0 }))

    await stack.redo()
    expect(api.updateItem).toHaveBeenCalledWith('i1', expect.objectContaining({ x: 200 }))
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

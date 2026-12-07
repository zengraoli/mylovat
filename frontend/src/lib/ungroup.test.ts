import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api'
import { ungroupSelectedItems } from './ungroup'
import { useStore } from '@/store'
import type { CanvasItem, CanvasPage } from '@/types'

vi.mock('@/api', () => ({
  api: {
    ungroup: vi.fn(),
    batchUpdateItems: vi.fn(),
  },
}))

function item(id: string, groupId: string | null, z: number): CanvasItem {
  return {
    id, project_id: 'p1', page_id: 'page1', asset_id: `asset-${id}`, name: id,
    x: z * 100, y: 0, width: 80, height: 80, z, group_id: groupId,
    status: 'ready', error: null, payload: {},
  } as CanvasItem
}

describe('解除编组局部更新', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({
      activePageId: 'page1',
      pages: [{ id: 'page1', item_count: 3 } as CanvasPage],
      itemsByPage: {}, selectedByPage: {}, histories: {}, completedPageIds: [], toasts: [],
    })
    vi.mocked(api.batchUpdateItems).mockImplementation(async (pageId, updates) => {
      updates.forEach((update) => {
        const current = useStore.getState().itemsByPage[pageId].find((candidate) => candidate.id === update.id)
        if (current) useStore.getState().upsertItem({ ...current, ...update })
      })
      return { items: useStore.getState().itemsByPage[pageId] }
    })
  })

  it('保留两个编组图片之外的散图，并正确撤销和重做', async () => {
    const first = item('first', 'group1', 1)
    const second = item('second', 'group1', 2)
    const unrelated = item('unrelated', null, 3)
    const ungroupedFirst = { ...first, group_id: null }
    const ungroupedSecond = { ...second, group_id: null }
    useStore.setState({ itemsByPage: { page1: [first, second, unrelated] }, selectedByPage: { page1: ['first', 'second'] } })
    vi.mocked(api.ungroup).mockResolvedValue({ items: [ungroupedFirst, ungroupedSecond] })

    await ungroupSelectedItems('page1', [first, second])

    expect(useStore.getState().itemsByPage.page1.map((candidate) => candidate.id)).toEqual(['first', 'second', 'unrelated'])
    expect(useStore.getState().itemsByPage.page1.find((candidate) => candidate.id === 'unrelated')).toEqual(unrelated)
    expect(useStore.getState().pages[0].item_count).toBe(3)
    expect(useStore.getState().histories.page1.past).toHaveLength(1)

    await useStore.getState().undo('page1')
    expect(useStore.getState().itemsByPage.page1.map((candidate) => candidate.group_id)).toEqual(['group1', 'group1', null])
    expect(useStore.getState().itemsByPage.page1.find((candidate) => candidate.id === 'unrelated')).toEqual(unrelated)

    await useStore.getState().redo('page1')
    expect(useStore.getState().itemsByPage.page1.map((candidate) => candidate.group_id)).toEqual([null, null, null])
    expect(useStore.getState().itemsByPage.page1.find((candidate) => candidate.id === 'unrelated')).toEqual(unrelated)
    expect(vi.mocked(api.batchUpdateItems).mock.calls.flatMap((call) => call[1].map((update) => update.id))).toEqual([
      'second', 'first', 'first', 'second',
    ])
  })
})

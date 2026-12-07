import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryStack } from './history'
import type { CanvasItem, CanvasPage, Project } from './types'

vi.mock('./api', () => ({
  api: {
    setActivePage: vi.fn().mockResolvedValue({}),
    getPageItems: vi.fn().mockResolvedValue({ items: [] }),
    updateItem: vi.fn().mockResolvedValue({}),
    batchUpdateItems: vi.fn().mockResolvedValue({ items: [] }),
    restoreItem: vi.fn().mockResolvedValue({}),
    deleteItem: vi.fn().mockResolvedValue({}),
  },
}))

import { api } from './api'
import { useStore } from './store'

const project: Project = {
  id: 'p1', name: '项目', active_page_id: 'page1', created_at: '2026-01-01', updated_at: '2026-01-01',
}
const pages: CanvasPage[] = [
  { id: 'page1', project_id: 'p1', name: '页面 1', position: 1, item_count: 0, created_at: '', updated_at: '' },
  { id: 'page2', project_id: 'p1', name: '页面 2', position: 2, item_count: 0, created_at: '', updated_at: '' },
]

function item(id: string, pageId: string, status: CanvasItem['status'] = 'ready'): CanvasItem {
  return {
    id, project_id: 'p1', page_id: pageId, asset_id: 'a1', name: '图片', x: 0, y: 0,
    width: 100, height: 100, z: 1, group_id: null, status, error: null, payload: {},
    asset: { id: 'a1' } as CanvasItem['asset'],
  }
}

describe('多页面前端状态', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({
      project, pages, activePageId: 'page2', itemsByPage: { page1: [], page2: [] },
      jobs: {}, references: [], messages: [], agentRunning: false, selectedByPage: {},
      viewsByPage: {}, completedPageIds: [], chatRefIds: [], toasts: [], draft: null, histories: {},
    })
  })

  it('后台页面独立更新并设置完成提醒', () => {
    useStore.getState().upsertItem(item('i1', 'page1', 'generating'))
    useStore.getState().upsertItem(item('i1', 'page1', 'ready'))
    const state = useStore.getState()
    expect(state.activePageId).toBe('page2')
    expect(state.itemsByPage.page1[0].status).toBe('ready')
    expect(state.itemsByPage.page2).toEqual([])
    expect(state.completedPageIds).toEqual(['page1'])
  })

  it('切换页面不会清空另一页选择', async () => {
    useStore.getState().setSelection(['i1'], 'page1')
    useStore.getState().setSelection(['i2'], 'page2')
    await useStore.getState().switchPage('page1')
    expect(useStore.getState().selectedByPage.page2).toEqual(['i2'])
    await useStore.getState().switchPage('page2')
    expect(useStore.getState().selectedByPage.page1).toEqual(['i1'])
    expect(useStore.getState().completedPageIds).toEqual([])
  })

  it('每页撤销历史互不影响', async () => {
    useStore.getState().record('移动页面 1', [{ id: 'i1', before: item('i1', 'page1'), after: { ...item('i1', 'page1'), x: 100 } }])
    useStore.getState().record('移动页面 2', [{ id: 'i2', before: item('i2', 'page2'), after: { ...item('i2', 'page2'), x: 200 } }])
    await useStore.getState().undo('page1')
    expect(api.batchUpdateItems).toHaveBeenCalledWith('page1', [expect.objectContaining({ id: 'i1', x: 0 })])
    expect(api.updateItem).not.toHaveBeenCalledWith('i2', expect.anything())
    expect(useStore.getState().histories.page2.past).toHaveLength(1)
    expect(useStore.getState().histories.page1.future).toHaveLength(1)
  })

  it('组闭包只扩展当前页，不影响另一页', () => {
    useStore.setState({
      itemsByPage: {
        page1: [{ ...item('i1', 'page1'), group_id: 'g1' }, { ...item('i2', 'page1'), group_id: 'g1' }],
        page2: [{ ...item('i3', 'page2'), group_id: 'g1' }],
      },
    })
    useStore.getState().setSelection(['i1'], 'page1')
    expect(useStore.getState().selectedByPage.page1).toEqual(['i1', 'i2'])
    expect(useStore.getState().selectedByPage.page2 || []).toEqual([])
  })

  it('移出参考关系不移除任何画布元素', () => {
    useStore.setState({
      itemsByPage: { page1: [item('i1', 'page1')], page2: [item('i2', 'page2')] },
      references: [{ id: 'r1' } as any],
    })
    useStore.getState().removeReference('r1')
    expect(useStore.getState().references).toEqual([])
    expect(useStore.getState().itemsByPage.page1).toHaveLength(1)
    expect(useStore.getState().itemsByPage.page2).toHaveLength(1)
  })
})

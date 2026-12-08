import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryStack } from './history'
import type { CanvasItem, CanvasPage, Project } from './types'
import { TEST_CAPABILITIES, TEST_PROJECT, TEST_SETTINGS } from './test/fixtures'

vi.mock('./api', () => ({
  api: {
    setActivePage: vi.fn().mockResolvedValue({}),
    getPageItems: vi.fn().mockResolvedValue({ items: [] }),
    updateItem: vi.fn().mockResolvedValue({}),
    batchUpdateItems: vi.fn().mockResolvedValue({ items: [] }),
    restoreItem: vi.fn().mockResolvedValue({}),
    deleteItem: vi.fn().mockResolvedValue({}),
    updateImageSettings: vi.fn().mockImplementation((pid, patch) => Promise.resolve({ image_settings: { ...patch }, quality_reset: false })),
    generate: vi.fn().mockResolvedValue({}),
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
    width: 100, height: 100, z: 1, group_id: null, hidden: false, locked: false, status, error: null, payload: {},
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


describe('v0.4 项目草稿与画同款', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({
      project: TEST_PROJECT, capabilities: TEST_CAPABILITIES, activePageId: 'page1',
      composerDrafts: {}, chatRefIds: [], draft: null, toasts: [],
    })
  })

  it('模式与提示词按项目隔离，切换 mode 不影响 Agent 状态', () => {
    useStore.setState({ agentRunning: true })
    useStore.getState().setComposerText('项目一提示词')
    useStore.getState().setGenerationMode('image')
    useStore.getState().setComposerCount(3)
    useStore.setState({ project: { ...TEST_PROJECT, id: 'p2' } })
    useStore.getState().setComposerText('项目二提示词')
    expect(useStore.getState().composerDrafts.p2).toEqual({ mode: 'agent', prompt: '项目二提示词', n: 1 })
    useStore.setState({ project: TEST_PROJECT })
    expect(useStore.getState().composerDrafts.p1).toEqual({ mode: 'image', prompt: '项目一提示词', n: 3 })
    expect(useStore.getState().agentRunning).toBe(true)
  })

  it('画同款完整回填并切到图像，不自动生成；历史缺字段有提示', async () => {
    const generated = {
      ...item('source', 'page1'),
      asset: {
        id: 'a-generated', name: '海报', width: 1536, height: 864, source: 'generated', prompt: '原始海报',
        params: {
          model: 'gpt-image-2.6-flare', requested_quality: 'low', quality: 'high', requested_size: '1536x864',
          ratio: '16:9', complexity: 'medium', n: 2, reference_asset_ids: ['ref1', 'ref2'],
        },
        parent_asset_id: null, url: '', download_url: '', created_at: '',
      },
    } as CanvasItem
    vi.mocked(api.updateImageSettings).mockResolvedValue({ image_settings: {
      model: 'gpt-image-2.6-flare', quality: 'low', complexity: 'medium', ratio: '16:9', size: '1536x864',
    }, quality_reset: false })
    const missing = await useStore.getState().reuseItem(generated)
    expect(missing).toBe(false)
    expect(useStore.getState().composerDrafts.p1).toEqual({ mode: 'image', prompt: '原始海报', n: 2 })
    expect(useStore.getState().chatRefIds).toEqual(['ref1', 'ref2'])
    expect(useStore.getState().project?.image_settings?.model).toBe('gpt-image-2.6-flare')
    expect(api.generate).not.toHaveBeenCalled()

    vi.mocked(api.updateImageSettings).mockImplementation((pid, patch) => Promise.resolve({
      image_settings: { ...TEST_SETTINGS, ...patch }, quality_reset: false,
    }))
    const historical = {
      ...item('old', 'page1'),
      asset: { ...generated.asset!, params: {}, parent_asset_id: 'parent-1', prompt: '旧提示词' },
    } as CanvasItem
    expect(await useStore.getState().reuseItem(historical)).toBe(true)
    expect(useStore.getState().composerDrafts.p1.mode).toBe('image')
    expect(useStore.getState().chatRefIds).toEqual(['parent-1'])
    expect(api.generate).not.toHaveBeenCalled()
  })
})


describe('项目设置并发保存', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({ project: TEST_PROJECT, capabilities: TEST_CAPABILITIES, toasts: [] })
  })

  it('按项目串行发送，旧响应后返回也不能覆盖新质量', async () => {
    let resolveFirst!: (value: any) => void
    let resolveSecond!: (value: any) => void
    vi.mocked(api.updateImageSettings)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))

    const first = useStore.getState().updateImageSettings({ model: 'gpt-image-2.6-flare' })
    const second = useStore.getState().updateImageSettings({ quality: 'low' })
    await Promise.resolve()
    expect(api.updateImageSettings).toHaveBeenCalledTimes(1)
    expect(useStore.getState().project?.image_settings?.quality).toBe('low')

    resolveFirst({
      image_settings: { model: 'gpt-image-2.6-flare', quality: 'auto', complexity: 'high', ratio: '1:1', size: '1024x1024' },
      quality_reset: false,
    })
    await first
    await Promise.resolve()
    expect(useStore.getState().project?.image_settings?.quality).toBe('low')
    expect(api.updateImageSettings).toHaveBeenCalledTimes(2)

    resolveSecond({
      image_settings: { model: 'gpt-image-2.6-flare', quality: 'low', complexity: 'high', ratio: '1:1', size: '1024x1024' },
      quality_reset: false,
    })
    await second
    expect(useStore.getState().project?.image_settings).toMatchObject({ model: 'gpt-image-2.6-flare', quality: 'low' })
    expect(vi.mocked(api.updateImageSettings).mock.calls[1][1]).toMatchObject({ model: 'gpt-image-2.6-flare', quality: 'low' })
  })
})

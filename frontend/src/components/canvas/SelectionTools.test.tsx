import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SelectionTools from './SelectionTools'
import { DEFAULT_ADJUST } from '@/lib/imageAdjust'
import type { CanvasItem } from '@/types'
import { useStore } from '@/store'
import { TEST_CAPABILITIES, TEST_PROJECT } from '@/test/fixtures'

vi.mock('@/api', () => ({ api: {
  transformItem: vi.fn().mockResolvedValue({}),
  editItem: vi.fn().mockResolvedValue({}),
  estimateImageCost: vi.fn().mockResolvedValue({ estimable: true, currency: 'USD', min: '0.1', max: '0.1', basis: 'output_only', pricing_version: 'test', source: 'test' }),
} }))
import { api } from '@/api'

const item = {
  id: 'i1', project_id: 'p', page_id: 'page', asset_id: 'a', name: '图片', x: 0, y: 0,
  width: 100, height: 100, z: 1, group_id: null, status: 'ready', error: null, payload: {},
  asset: { id: 'a', width: 1024, height: 1024, download_url: '/download' },
} as CanvasItem

function renderTools(overrides: Partial<Parameters<typeof SelectionTools>[0]> = {}) {
  const props: Parameters<typeof SelectionTools>[0] = {
    item, fontSize: 14, mode: null, onMode: vi.fn(), onSame: vi.fn(), onAddReference: vi.fn(), onTransform: vi.fn(), onToast: vi.fn(),
    cropRect: { x: 0, y: 0, w: 100, h: 100 }, onCropRect: vi.fn(), onCropApply: vi.fn(),
    busy: false, setBusy: vi.fn(), adjust: DEFAULT_ADJUST, onAdjust: vi.fn(), ...overrides,
  }
  render(<SelectionTools {...props} />)
  return props
}

describe('单图工具栏与调色', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({ capabilities: TEST_CAPABILITIES, project: TEST_PROJECT })
  })

  it('变清晰只打开选择弹层，不立即调用任何接口', async () => {
    const props = renderTools()
    fireEvent.click(screen.getByTitle('选择模型高清或本地快速放大'))
    expect(props.onMode).toHaveBeenCalledWith('enhance')
    expect(api.transformItem).not.toHaveBeenCalled()
    expect(api.editItem).not.toHaveBeenCalled()
  })

  it('取消和本地放大保持原路径，模型高清默认 high、low、单张', async () => {
    const props = renderTools({ mode: 'enhance' })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(props.onMode).toHaveBeenCalledWith(null)
    expect(api.transformItem).not.toHaveBeenCalled()
    expect(api.editItem).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '生成高清新图' }))
    await waitFor(() => expect(api.editItem).toHaveBeenCalledWith('i1', {
      tool: 'enhance_model', model: 'gpt-image-2.6-sunburst', size: '2048x2048', quality: 'high', complexity: 'low',
    }))
    fireEvent.click(screen.getByRole('button', { name: '本地放大为新图' }))
    await waitFor(() => expect(api.transformItem).toHaveBeenCalledWith('i1', { op: 'enhance' }))
  })

  it('更多菜单只展示本版五个已实现入口', async () => {
    renderTools()
    fireEvent.pointerDown(screen.getByTitle('更多图片工具'))
    fireEvent.click(screen.getByTitle('更多图片工具'))
    for (const label of ['扩图改比例', '智能消除', '裁剪', '调色', '翻转与旋转']) {
      expect(await screen.findByText(label)).toBeTruthy()
    }
    expect(screen.queryByText('拆分图层')).toBeNull()
  })

  it('取消和重置不请求，应用只提交一次完整参数', async () => {
    const props = renderTools({ mode: 'adjust', adjust: { brightness: 1.2, contrast: 0.8, saturation: 1.1, temperature: 30 } })
    fireEvent.click(screen.getByRole('button', { name: '重置' }))
    expect(props.onAdjust).toHaveBeenCalledWith(DEFAULT_ADJUST)
    expect(api.transformItem).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(props.onMode).toHaveBeenCalledWith(null)
    expect(api.transformItem).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '应用为新图' }))
    fireEvent.click(screen.getByRole('button', { name: '应用为新图' }))
    await waitFor(() => expect(api.transformItem).toHaveBeenCalledTimes(1))
    expect(api.transformItem).toHaveBeenCalledWith('i1', { op: 'adjust', brightness: 1.2, contrast: 0.8, saturation: 1.1, temperature: 30 })
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SelectionTools from './SelectionTools'
import { DEFAULT_ADJUST } from '@/lib/imageAdjust'
import type { CanvasItem } from '@/types'

vi.mock('@/api', () => ({ api: {
  transformItem: vi.fn().mockResolvedValue({}),
  editItem: vi.fn().mockResolvedValue({}),
} }))
import { api } from '@/api'

const item = {
  id: 'i1', project_id: 'p', page_id: 'page', asset_id: 'a', name: '图片', x: 0, y: 0,
  width: 100, height: 100, z: 1, group_id: null, status: 'ready', error: null, payload: {},
  asset: { id: 'a', download_url: '/download' },
} as CanvasItem

function renderTools(overrides: Partial<Parameters<typeof SelectionTools>[0]> = {}) {
  const props: Parameters<typeof SelectionTools>[0] = {
    item, fontSize: 14, mode: null, onMode: vi.fn(), onSame: vi.fn(), onToast: vi.fn(),
    cropRect: { x: 0, y: 0, w: 100, h: 100 }, onCropRect: vi.fn(), onCropApply: vi.fn(),
    busy: false, setBusy: vi.fn(), adjust: DEFAULT_ADJUST, onAdjust: vi.fn(), ...overrides,
  }
  render(<SelectionTools {...props} />)
  return props
}

describe('单图工具栏与调色', () => {
  beforeEach(() => vi.clearAllMocks())

  it('变清晰直接提交本地 enhance，不调用改图模型', async () => {
    renderTools()
    fireEvent.click(screen.getByTitle('2×放大与适度锐化，不调用模型，不恢复原本不存在的细节'))
    await waitFor(() => expect(api.transformItem).toHaveBeenCalledWith('i1', { op: 'enhance' }))
    expect(api.editItem).not.toHaveBeenCalled()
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

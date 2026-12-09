import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EraseEditor from './EraseEditor'
import { api } from '@/api'
import { useStore } from '@/store'
import { TEST_CAPABILITIES, TEST_PROJECT } from '@/test/fixtures'
import type { CanvasItem } from '@/types'

vi.mock('@/api', () => ({ api: { regionEditItem: vi.fn().mockResolvedValue({ job_id: 'j', item_id: 'new' }), eraseItem: vi.fn() } }))
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock as any

const item = {
  id: 'i1', project_id: 'p1', page_id: 'page1', asset_id: 'a1', name: '图片', x: 0, y: 0,
  width: 200, height: 100, z: 1, group_id: null, hidden: false, locked: false, status: 'ready', error: null, payload: {},
  asset: { id: 'a1', width: 400, height: 200 },
} as CanvasItem

describe('涂抹选区修改', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({ capabilities: TEST_CAPABILITIES, project: TEST_PROJECT })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 520, height: 100, left: 0, top: 0, right: 520, bottom: 100, x: 0, y: 0, toJSON: () => ({}) })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
      globalCompositeOperation: 'source-over', fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '',
    } as any)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['mask'], { type: 'image/png' })))
    Object.assign(HTMLCanvasElement.prototype, { setPointerCapture: vi.fn() })
  })

  it('选区和非空说明都填写才提交，默认 low 单张且不携带项目尺寸', async () => {
    const imageSettings = { ...TEST_PROJECT.image_settings!, size: '1536x1024', ratio: '3:2' }
    useStore.setState({ project: { ...TEST_PROJECT, image_settings: imageSettings } })
    render(<EraseEditor item={item} left={10} top={80} displayWidth={200} displayHeight={100} containerWidth={800} onClose={vi.fn()} onToast={vi.fn()} variant="region" />)
    const canvas = screen.getByLabelText('涂抹要修改的区域')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 80, width: 200, height: 100, right: 210, bottom: 180, x: 10, y: 80, toJSON: () => ({}) })
    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 60, clientY: 130 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    const submit = screen.getByRole('button', { name: '生成新图' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('想怎么改'), { target: { value: '改成金属材质' } })
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    await waitFor(() => expect(api.regionEditItem).toHaveBeenCalledWith('i1', expect.any(Blob), '改成金属材质', 'low', {
      model: imageSettings.model, complexity: imageSettings.complexity,
    }))
    expect(api.eraseItem).not.toHaveBeenCalled()
  })
})

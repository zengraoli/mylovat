import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AnnotateEditor from './AnnotateEditor'
import { api } from '@/api'
import { useStore } from '@/store'
import { TEST_CAPABILITIES, TEST_PROJECT } from '@/test/fixtures'
import type { CanvasItem } from '@/types'

vi.mock('@/api', () => ({ api: {
  markupEditItem: vi.fn(), regionEditItem: vi.fn(), eraseItem: vi.fn(),
} }))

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

function context() {
  return {
    clearRect: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    arc: vi.fn(), fill: vi.fn(), fillText: vi.fn(), globalCompositeOperation: 'source-over', fillStyle: '', strokeStyle: '',
    lineWidth: 1, lineCap: '', lineJoin: '', font: '', textAlign: '', textBaseline: '',
  }
}

function renderEditor(onSendToConversation = vi.fn()) {
  const onClose = vi.fn()
  render(<AnnotateEditor item={item} left={10} top={200} displayWidth={200} displayHeight={100} containerWidth={800} onClose={onClose} onToast={vi.fn()} onSendToConversation={onSendToConversation} />)
  fireEvent.click(screen.getByRole('button', { name: '圈选评论' }))
  const canvas = screen.getByLabelText('点击物体添加编号，拖动编号调整位置') as HTMLCanvasElement
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 200, width: 200, height: 100, right: 210, bottom: 300, x: 10, y: 200, toJSON: () => ({}) })
  fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 60, clientY: 250 })
  fireEvent.pointerUp(canvas, { pointerId: 1 })
  return { canvas, onClose, onSendToConversation }
}

describe('标定编辑器', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({ capabilities: TEST_CAPABILITIES, project: TEST_PROJECT })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 520, height: 300, left: 0, top: 0, right: 520, bottom: 300, x: 0, y: 0, toJSON: () => ({}) })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context() as any)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['markup'], { type: 'image/png' })))
    Object.assign(HTMLCanvasElement.prototype, { setPointerCapture: vi.fn() })
  })

  it('直接修改失败保留说明，空说明时两个提交入口都禁用且不携带项目尺寸', async () => {
    vi.mocked(api.markupEditItem).mockRejectedValue(new Error('假模型失败'))
    const imageSettings = { ...TEST_PROJECT.image_settings!, size: '2048x2048', ratio: '1:1' }
    useStore.setState({ project: { ...TEST_PROJECT, image_settings: imageSettings } })
    renderEditor()
    expect(screen.getByRole('button', { name: '直接修改' })).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByLabelText('说明 1'), { target: { value: '把花瓶改成蓝色' } })
    fireEvent.click(screen.getByRole('button', { name: '直接修改' }))
    await waitFor(() => expect(api.markupEditItem).toHaveBeenCalledTimes(1))
    expect(screen.getByLabelText('说明 1')).toHaveProperty('value', '把花瓶改成蓝色')
    expect(screen.getByText('假模型失败')).toBeTruthy()
    expect(vi.mocked(api.markupEditItem).mock.calls[0][2]).toEqual([{ number: 1, instruction: '把花瓶改成蓝色' }])
    expect(vi.mocked(api.markupEditItem).mock.calls[0][4]).toEqual({
      model: imageSettings.model, complexity: imageSettings.complexity,
    })
  })

  it('发送对话只准备本地草稿，不上传、不调用模型', async () => {
    const { onSendToConversation } = renderEditor()
    fireEvent.change(screen.getByLabelText('说明 1'), { target: { value: '去掉背景人物' } })
    fireEvent.click(screen.getByRole('button', { name: '发送至对话' }))
    await waitFor(() => expect(onSendToConversation).toHaveBeenCalledTimes(1))
    expect(onSendToConversation.mock.calls[0][0].comments).toEqual([{ number: 1, instruction: '去掉背景人物' }])
    expect(api.markupEditItem).not.toHaveBeenCalled()
    expect(api.regionEditItem).not.toHaveBeenCalled()
  })
})


describe('标定提交互斥', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({ capabilities: TEST_CAPABILITIES, project: TEST_PROJECT })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 520, height: 300, left: 0, top: 0, right: 520, bottom: 300, x: 0, y: 0, toJSON: () => ({}) })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context() as any)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['markup'], { type: 'image/png' })))
    Object.assign(HTMLCanvasElement.prototype, { setPointerCapture: vi.fn() })
  })

  it('直接修改进行中不能再次发送对话', async () => {
    let resolveEdit!: (value: any) => void
    vi.mocked(api.markupEditItem).mockImplementation(() => new Promise((resolve) => { resolveEdit = resolve }))
    const { onSendToConversation } = renderEditor()
    fireEvent.change(screen.getByLabelText('说明 1'), { target: { value: '改色' } })
    fireEvent.click(screen.getByRole('button', { name: '直接修改' }))
    await waitFor(() => expect(api.markupEditItem).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: '发送至对话' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: '发送至对话' }))
    expect(onSendToConversation).not.toHaveBeenCalled()
    await act(async () => { resolveEdit({ job_id: 'j1', item_id: 'i2', annotation_id: 'a1' }) })
  })
})

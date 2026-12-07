import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import EraseEditor, { erasePoint } from './EraseEditor'
import type { CanvasItem } from '@/types'

vi.mock('@/api', () => ({ api: { eraseItem: vi.fn().mockResolvedValue({ job_id: 'j', item_id: 'new' }) } }))
import { api } from '@/api'

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock as any

const item = {
  id: 'i1', project_id: 'p', page_id: 'page', asset_id: 'a', name: '图片', x: 0, y: 0,
  width: 200, height: 100, z: 1, group_id: null, status: 'ready', error: null, payload: {},
  asset: { id: 'a', width: 400, height: 200 },
} as CanvasItem

function canvasContext() {
  return {
    clearRect: vi.fn(), fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    globalCompositeOperation: 'source-over', fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '',
  }
}

function renderEditor(onClose = vi.fn()) {
  render(<EraseEditor item={item} left={10} top={80} displayWidth={200} displayHeight={100} containerWidth={900} onClose={onClose} onToast={vi.fn()} />)
  const canvas = screen.getByLabelText('涂抹要消除的区域') as HTMLCanvasElement
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 80, width: 200, height: 100, right: 210, bottom: 180, x: 10, y: 80, toJSON: () => ({}) })
  return { canvas, onClose }
}

function submitButton() {
  return screen.getByText('消除为新图').closest('button') as HTMLButtonElement
}

function paint(canvas: HTMLCanvasElement) {
  fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 60, clientY: 130 })
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 110, clientY: 130 })
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 110, clientY: 130 })
}

describe('智能消除编辑器', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => canvasContext() as any)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['mask'], { type: 'image/png' })))
    Object.assign(HTMLCanvasElement.prototype, { setPointerCapture: vi.fn() })
  })

  it('Stage 缩放和图片显示缩放后仍换算到原图像素', () => {
    expect(erasePoint(60, 130, { left: 10, top: 80, width: 200, height: 100 }, 400, 200)).toEqual({ x: 100, y: 100 })
  })

  it('一笔支持撤销、重做和清空，取消零请求', () => {
    const { canvas, onClose } = renderEditor()
    const submit = submitButton()
    expect(submit.disabled).toBe(true)
    paint(canvas)
    expect(submit.disabled).toBe(false)
    fireEvent.click(screen.getByLabelText('撤销一笔'))
    expect(submit.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('重做一笔'))
    expect(submit.disabled).toBe(false)
    fireEvent.click(screen.getByTitle('清空'))
    expect(submit.disabled).toBe(true)
    fireEvent.click(screen.getByText('取消'))
    expect(onClose).toHaveBeenCalled()
    expect(api.eraseItem).not.toHaveBeenCalled()
  })

  it('只有明确提交才调用一次，默认低质量并锁定重复提交', async () => {
    const { canvas } = renderEditor()
    paint(canvas)
    const submit = submitButton()
    fireEvent.click(submit)
    fireEvent.click(submit)
    await waitFor(() => expect(api.eraseItem).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.eraseItem).mock.calls[0][0]).toBe('i1')
    expect(vi.mocked(api.eraseItem).mock.calls[0][2]).toBe('low')
    expect(vi.mocked(api.eraseItem).mock.calls[0][1]).toBeInstanceOf(Blob)
  })
})

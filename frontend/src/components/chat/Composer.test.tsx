import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Composer from './Composer'
import { api } from '@/api'
import { useStore } from '@/store'

function image(name: string) {
  return new File(['image'], name, { type: 'image/png' })
}

describe('对话输入框', () => {
  beforeEach(() => {
    useStore.setState({ activePageId: 'page1', itemsByPage: { page1: [] }, selectedByPage: {}, references: [], chatRefIds: [], agentRunning: false, toasts: [] })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('空页面使用稳定选择器并可正常渲染', () => {
    useStore.setState({ activePageId: null, itemsByPage: {}, selectedByPage: {}, references: [], chatRefIds: [], agentRunning: false })
    render(<Composer projectId="p1" />)
    expect(screen.getByPlaceholderText('说一句需求，或选中图片后说怎么改…')).toBeTruthy()
  })

  it('拖入多张图片时上传到当前页面并加入对话引用', async () => {
    const upload = vi.spyOn(api, 'uploadFiles').mockResolvedValue({
      items: [{ id: 'i1', asset_id: 'a1' }, { id: 'i2', asset_id: 'a2' }] as any,
    })
    render(<Composer projectId="p1" />)
    const dropzone = screen.getByTestId('composer-dropzone')
    const files = [image('one.png'), image('two.png')]

    fireEvent.dragEnter(dropzone, { dataTransfer: { files } })
    expect(dropzone.getAttribute('data-dragging')).toBe('true')
    fireEvent.drop(dropzone, { dataTransfer: { files } })

    await waitFor(() => expect(upload).toHaveBeenCalledWith('p1', files, 'page1'))
    expect(useStore.getState().chatRefIds).toEqual(['a1', 'a2'])
    expect(dropzone.getAttribute('data-dragging')).toBe('false')
  })

  it('提示非图片文件且不上传', async () => {
    const upload = vi.spyOn(api, 'uploadFiles').mockResolvedValue({ items: [] })
    render(<Composer projectId="p1" />)
    const file = new File(['text'], 'notes.txt', { type: 'text/plain' })

    fireEvent.drop(screen.getByTestId('composer-dropzone'), { dataTransfer: { files: [file] } })

    await waitFor(() => expect(useStore.getState().toasts[0]?.text).toBe('只能添加图片文件，非图片文件已忽略'))
    expect(upload).not.toHaveBeenCalled()
  })

  it('上传完成前忽略重复拖入', async () => {
    let resolveUpload!: (value: { items: any[] }) => void
    const upload = vi.spyOn(api, 'uploadFiles').mockImplementation(() => new Promise((resolve) => { resolveUpload = resolve }))
    render(<Composer projectId="p1" />)
    const dropzone = screen.getByTestId('composer-dropzone')
    const files = [image('one.png')]

    fireEvent.drop(dropzone, { dataTransfer: { files } })
    fireEvent.drop(dropzone, { dataTransfer: { files } })
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
    await act(async () => { resolveUpload({ items: [{ id: 'i1', asset_id: 'a1' }] }) })

    expect(useStore.getState().chatRefIds).toEqual(['a1'])
  })

  it('上传中禁止发送，完成后携带新引用正常发送', async () => {
    let resolveUpload!: (value: { items: any[] }) => void
    vi.spyOn(api, 'uploadFiles').mockImplementation(() => new Promise((resolve) => { resolveUpload = resolve }))
    const sendMessage = vi.spyOn(api, 'sendMessage').mockResolvedValue({})
    render(<Composer projectId="p1" />)
    const textarea = screen.getByPlaceholderText('说一句需求，或选中图片后说怎么改…')
    const sendButton = screen.getByTitle('发送') as HTMLButtonElement
    fireEvent.change(textarea, { target: { value: '参考新图修改' } })
    fireEvent.drop(screen.getByTestId('composer-dropzone'), { dataTransfer: { files: [image('new-ref.png')] } })

    await waitFor(() => expect(sendButton.disabled).toBe(true))
    fireEvent.click(sendButton)
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' })
    expect(sendMessage).not.toHaveBeenCalled()

    await act(async () => { resolveUpload({ items: [{ id: 'i1', asset_id: 'new-asset' }] }) })
    await waitFor(() => expect(sendButton.disabled).toBe(false))
    fireEvent.click(sendButton)

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', '参考新图修改', ['new-asset'], 'page1'))
  })
})

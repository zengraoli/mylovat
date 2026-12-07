import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Composer from './Composer'
import { api } from '@/api'
import { useStore } from '@/store'
import { TEST_CAPABILITIES, TEST_PROJECT, TEST_SETTINGS } from '@/test/fixtures'

function image(name: string) {
  return new File(['image'], name, { type: 'image/png' })
}

describe('对话输入框', () => {
  beforeEach(() => {
    vi.spyOn(api, 'estimateImageCost').mockResolvedValue({ estimable: true, currency: 'USD', min: '0.01', max: '0.01', basis: 'output_only', pricing_version: 'test', source: 'test' })
    useStore.setState({
      project: TEST_PROJECT, capabilities: TEST_CAPABILITIES, capabilitiesError: null, imageSizeError: null,
      activePageId: 'page1', itemsByPage: { page1: [] }, selectedByPage: {}, references: [], chatRefIds: [],
      agentRunning: false, toasts: [], composerDrafts: { p1: { mode: 'agent', prompt: '', n: 1 } },
    })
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

    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('p1', '参考新图修改', ['new-asset'], 'page1', TEST_SETTINGS))
  })
})


describe('Agent／图像工作方式', () => {
  beforeEach(() => {
    vi.spyOn(api, 'estimateImageCost').mockResolvedValue({ estimable: true, currency: 'USD', min: '0.01', max: '0.02', basis: 'output_only', pricing_version: 'test', source: 'test' })
    useStore.setState({
      project: TEST_PROJECT, capabilities: TEST_CAPABILITIES, capabilitiesError: null, imageSizeError: null,
      activePageId: 'page1', itemsByPage: { page1: [] }, selectedByPage: {}, references: [], chatRefIds: [],
      agentRunning: false, toasts: [], composerDrafts: { p1: { mode: 'agent', prompt: '', n: 1 } },
    })
  })

  afterEach(() => vi.restoreAllMocks())

  async function switchToImage() {
    const trigger = screen.getByTitle('工作方式')
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByText('图像 · 直接生成，不经过 Agent'))
  }

  it('默认 Agent，菜单只有 Agent 和图像，切换保留提示词与多参考图', async () => {
    render(<Composer projectId="p1" />)
    expect(screen.getByTestId('composer-dropzone').getAttribute('data-mode')).toBe('agent')
    const trigger = screen.getByTitle('工作方式')
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2)
    fireEvent.click(screen.getByText('图像 · 直接生成，不经过 Agent'))
    const textarea = screen.getByPlaceholderText('输入提示词，直接生成图片，不经过 Agent…')
    fireEvent.change(textarea, { target: { value: '两张参考图生成海报' } })
    useStore.getState().setChatRefs(['a1', 'a2'])
    fireEvent.pointerDown(screen.getByTitle('工作方式'))
    fireEvent.click(screen.getByTitle('工作方式'))
    fireEvent.click(await screen.findByText('Agent'))
    expect((screen.getByPlaceholderText('说一句需求，或选中图片后说怎么改…') as HTMLTextAreaElement).value).toBe('两张参考图生成海报')
    expect(useStore.getState().chatRefIds).toEqual(['a1', 'a2'])
    expect(useStore.getState().project?.image_settings).toEqual(TEST_SETTINGS)
  })

  it('图像模式只走直接生成，冻结参数且防止重复提交', async () => {
    let resolveGenerate!: (value: { job_id: string; item_ids: string[] }) => void
    const generate = vi.spyOn(api, 'generate').mockImplementation(() => new Promise((resolve) => { resolveGenerate = resolve }))
    const sendMessage = vi.spyOn(api, 'sendMessage').mockResolvedValue({})
    render(<Composer projectId="p1" />)
    await switchToImage()
    fireEvent.change(screen.getByPlaceholderText('输入提示词，直接生成图片，不经过 Agent…'), { target: { value: '原始提示词' } })
    act(() => {
      useStore.getState().setChatRefs(['a1', 'a2'])
      useStore.setState({ project: { ...TEST_PROJECT, image_settings: {
        model: 'gpt-image-2.6-flare', quality: 'low', complexity: 'high', ratio: '16:9', size: '1536x864',
      } } })
      useStore.getState().setComposerCount(2)
    })
    const button = screen.getByTitle('生成')
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
    expect(generate.mock.calls[0][1]).toMatchObject({
      prompt: '原始提示词', model: 'gpt-image-2.6-flare', quality: 'low', complexity: 'high',
      size: '1536x864', n: 2, reference_asset_ids: ['a1', 'a2'], page_id: 'page1',
    })
    useStore.setState({ project: { ...TEST_PROJECT, image_settings: { ...TEST_SETTINGS, model: 'gpt-image-2' } } })
    expect(sendMessage).not.toHaveBeenCalled()
    await act(async () => { resolveGenerate({ job_id: 'j1', item_ids: ['i1'] }) })
  })

  it('直接生成失败保留输入，Agent 运行不被模式切换停止', async () => {
    const generate = vi.spyOn(api, 'generate').mockRejectedValue(new Error('参数失败'))
    const stop = vi.spyOn(api, 'stopAgent').mockResolvedValue({})
    useStore.setState({ agentRunning: true })
    render(<Composer projectId="p1" />)
    await switchToImage()
    expect(stop).not.toHaveBeenCalled()
    expect(useStore.getState().agentRunning).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('输入提示词，直接生成图片，不经过 Agent…'), { target: { value: '保留这段提示词' } })
    fireEvent.click(screen.getByTitle('生成'))
    await waitFor(() => expect(generate).toHaveBeenCalledOnce())
    expect((screen.getByPlaceholderText('输入提示词，直接生成图片，不经过 Agent…') as HTMLTextAreaElement).value).toBe('保留这段提示词')
  })
})

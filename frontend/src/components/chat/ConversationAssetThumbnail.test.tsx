import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ConversationAssetThumbnail from './ConversationAssetThumbnail'
import { useStore } from '@/store'
import type { ProjectReference } from '@/types'

vi.mock('@/api', () => ({ api: {
  referenceFromAsset: vi.fn(),
  sendMessage: vi.fn(),
  generate: vi.fn(),
  editItem: vi.fn(),
} }))
import { api } from '@/api'

function reference(assetId = 'a1'): ProjectReference {
  return {
    id: `ref-${assetId}`, project_id: 'p1', asset_id: assetId, name: '图片', note: '', origin: 'uploaded',
    created_at: '', updated_at: '',
    asset: { id: assetId, name: '图片', width: 64, height: 64, source: 'uploaded', prompt: null, params: {}, parent_asset_id: null, url: '', download_url: '', created_at: '' },
  }
}

describe('对话图片加入参考', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useStore.setState({
      project: { id: 'p1', name: '项目', active_page_id: 'page', created_at: '', updated_at: '' },
      references: [reference()], chatRefIds: [], toasts: [],
    })
  })

  it('普通点击只预览，独立按钮加入、去重并取消，不调用生成或发送', async () => {
    render(<ConversationAssetThumbnail projectId="p1" assetId="a1" />)
    fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(useStore.getState().chatRefIds).toEqual([])
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '加入参考' }))
    await waitFor(() => expect(useStore.getState().chatRefIds).toEqual(['a1']))
    expect(api.referenceFromAsset).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消参考' }))
    expect(useStore.getState().chatRefIds).toEqual([])
    expect(api.sendMessage).not.toHaveBeenCalled()
    expect(api.generate).not.toHaveBeenCalled()
    expect(api.editItem).not.toHaveBeenCalled()
  })

  it('旧数据缺少参考记录时幂等创建，切换项目后忽略旧响应', async () => {
    const ref = reference('a2')
    let resolveRequest: (value: { reference: ProjectReference }) => void = () => {}
    vi.mocked(api.referenceFromAsset).mockReturnValue(new Promise((resolve) => { resolveRequest = resolve }))
    useStore.setState({ references: [] })
    render(<ConversationAssetThumbnail projectId="p1" assetId="a2" />)
    fireEvent.click(screen.getByRole('button', { name: '加入参考' }))
    useStore.setState({ project: { id: 'p2', name: '其他', active_page_id: 'other', created_at: '', updated_at: '' } })
    resolveRequest({ reference: ref })
    await waitFor(() => expect(api.referenceFromAsset).toHaveBeenCalledTimes(1))
    expect(useStore.getState().chatRefIds).toEqual([])
    expect(useStore.getState().references).toEqual([])
  })
})

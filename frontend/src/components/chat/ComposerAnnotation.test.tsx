import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Composer from './Composer'
import { api } from '@/api'
import { useStore } from '@/store'
import { TEST_CAPABILITIES, TEST_PROJECT } from '@/test/fixtures'

vi.mock('@/components/CostHint', () => ({ default: () => null }))

describe('标注消息草稿', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useStore.setState({
      project: TEST_PROJECT, capabilities: TEST_CAPABILITIES, capabilitiesError: null, imageSizeError: null,
      activePageId: 'page1', itemsByPage: { page1: [] }, selectedByPage: {}, references: [], chatRefIds: [],
      agentRunning: false, toasts: [], composerDrafts: { p1: { mode: 'agent', prompt: '按编号修改', n: 1 } },
      annotationDraft: {
        sourceItemId: 'i1', sourceAssetId: 'a1', markup: new Blob(['markup'], { type: 'image/png' }),
        comments: [{ number: 1, instruction: '花瓶改蓝' }],
      },
    })
  })

  it('发送前不上传，消息失败保留草稿和已上传 annotation_id', async () => {
    vi.spyOn(api, 'createAnnotation').mockResolvedValue({ annotation: {
      id: 'annotation1', project_id: 'p1', page_id: 'page1', source_item_id: 'i1', source_asset_id: 'a1', comment_count: 1,
    } })
    vi.spyOn(api, 'sendMessage').mockRejectedValue(new Error('假消息失败'))
    render(<Composer projectId="p1" />)
    expect(screen.getByText('图片标注·1 条说明')).toBeTruthy()
    expect(api.createAnnotation).not.toHaveBeenCalled()
    expect(api.sendMessage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTitle('发送'))
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith('p1', '按编号修改', [], 'page1', TEST_PROJECT.image_settings, 'annotation1'))
    expect(useStore.getState().annotationDraft?.annotationId).toBe('annotation1')
    expect(useStore.getState().composerDrafts.p1.prompt).toBe('按编号修改')
  })
})

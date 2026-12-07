import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import GeneratePanel from './GeneratePanel'
import type { Draft } from '@/store'
import { useStore } from '@/store'
import { TEST_CAPABILITIES, TEST_SETTINGS } from '@/test/fixtures'

vi.mock('@/api', () => ({ api: {
  generate: vi.fn().mockResolvedValue({ job_id: 'j1', item_ids: ['i1', 'i2', 'i3'] }),
  estimateImageCost: vi.fn().mockResolvedValue({ estimable: true, currency: 'USD', min: '0.04536', max: '0.04536', basis: 'output_only', pricing_version: 'test', source: 'test' }),
} }))
import { api } from '@/api'

const draft: Draft = {
  x: 0, y: 0, width: 1024, height: 1024, page_id: 'page1', prompt: '三张系列海报',
  ...TEST_SETTINGS, ratio: '1:1', quality: 'low', n: 3, reference_asset_ids: ['ref-a', 'ref-b'],
}

describe('直接出图参数', () => {
  it('保留页面、多参考图和生成数量', async () => {
    useStore.setState({ capabilities: TEST_CAPABILITIES, capabilitiesError: null, imageSizeError: null, references: [] })
    render(<GeneratePanel projectId="p1" pageId="page1" draft={draft} onChange={vi.fn()} onClose={vi.fn()} onPickFromCanvas={vi.fn()} onToast={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '生成' }))
    await waitFor(() => expect(api.generate).toHaveBeenCalled())
    expect(vi.mocked(api.generate).mock.calls[0][1]).toMatchObject({
      page_id: 'page1', n: 3, reference_asset_ids: ['ref-a', 'ref-b'], ratio: '1:1', quality: 'low',
    })
  })
})

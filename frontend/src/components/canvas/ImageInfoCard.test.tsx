import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ImageInfoCard from './ImageInfoCard'
import { useStore } from '@/store'
import { TEST_CAPABILITIES } from '@/test/fixtures'
import type { CanvasItem } from '@/types'

function imageItem(params: Record<string, any>): CanvasItem {
  return {
    id: 'i1', project_id: 'p1', page_id: 'page1', asset_id: 'a1', name: '图', x: 0, y: 0,
    width: 1536, height: 864, z: 1, group_id: null, hidden: false, locked: false, status: 'ready', error: null, payload: {},
    asset: {
      id: 'a1', name: '图', width: 1536, height: 864, source: 'generated', prompt: '提示词', params,
      parent_asset_id: null, url: '', download_url: '', created_at: '',
    },
  }
}

describe('图片信息卡', () => {
  beforeEach(() => useStore.setState({ capabilities: TEST_CAPABILITIES }))

  it('默认展示模型参数，展开显示当时估算和真实 usage', () => {
    render(<ImageInfoCard item={imageItem({
      model: 'gpt-image-2.6-flare', requested_quality: 'low', requested_size: '1536x864', complexity: 'medium', n: 2,
      cost_estimate: { estimable: true, min: '0.01', max: '0.02', basis: 'output_only', pricing_version: 'test' },
      usage: { input_tokens: 12, output_tokens: 34, total_tokens: 46 },
    })} onClose={vi.fn()} />)
    expect(screen.getByText('GPT Image 2.6 Flare')).toBeTruthy()
    expect(screen.getByText('低')).toBeTruthy()
    fireEvent.click(screen.getByText('详细参数与用量'))
    expect(screen.getByText('1536x864')).toBeTruthy()
    expect(screen.getByText('约 $0.01～$0.02')).toBeTruthy()
    expect(screen.getByText('34')).toBeTruthy()
    expect(screen.queryByText('实际扣费')).toBeNull()
  })

  it('历史缺字段显示未记录，不编造 token 或费用', () => {
    render(<ImageInfoCard item={imageItem({})} onClose={vi.fn()} />)
    expect(screen.getAllByText('未记录').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText('详细参数与用量'))
    expect(screen.getAllByText('未记录').length).toBeGreaterThanOrEqual(5)
  })
})


describe('实际费用与积分', () => {
  it('多图任务明确显示合计且 partial 不伪装精确总价', () => {
    render(<ImageInfoCard item={imageItem({
      model: 'gpt-image-2.6-flare', n: 2,
      usage: { input_tokens: 10, output_tokens: 40 },
      actual_cost: { cost_usd: '0.001200000000', credits: '1.200000000', cost_status: 'partial', pricing_version: 'test', task_item_count: 2 },
    })} onClose={vi.fn()} />)
    fireEvent.click(screen.getByText('详细参数与用量'))
    expect(screen.getByText('本任务 2 张合计')).toBeTruthy()
    expect(screen.getByText('$0.001200 · 1.20 积分')).toBeTruthy()
    expect(screen.getByText(/完整 usage 缺失/)).toBeTruthy()
  })
})

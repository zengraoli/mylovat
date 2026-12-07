import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CostHint from './CostHint'
import { api } from '@/api'
import { TEST_SETTINGS } from '@/test/fixtures'

vi.mock('@/api', () => ({ api: { estimateImageCost: vi.fn() } }))

const response = {
  estimable: true, currency: 'USD', min: '0.01000', max: '0.01000',
  basis: 'output_only', pricing_version: 'test', source: 'official',
} as const

describe('输出费用提示', () => {
  beforeEach(() => vi.clearAllMocks())

  it('明确参数显示精确金额和本次张数合计', async () => {
    vi.mocked(api.estimateImageCost).mockResolvedValue({ ...response, min: '0.02000', max: '0.02000' })
    render(<CostHint settings={TEST_SETTINGS} n={2} />)
    expect(await screen.findByText('预计输出费用：约 $0.02000／本次 2 张')).toBeTruthy()
    expect(api.estimateImageCost).toHaveBeenCalledWith(expect.objectContaining({ n: 2, model: TEST_SETTINGS.model }))
    expect(screen.getByText('仅为图像输出估算，不含参考图和 Agent 费用，以实际账单为准')).toBeTruthy()
  })

  it('范围、Agent 单次和不可预估状态不伪造成 $0', async () => {
    vi.mocked(api.estimateImageCost).mockResolvedValue({ ...response, min: '0.01000', max: '0.03000' })
    const { rerender } = render(<CostHint settings={TEST_SETTINGS} n={1} mode="agent" />)
    expect(await screen.findByText('单次出图预计 $0.01000～$0.03000，实际取决于 Agent 调用次数')).toBeTruthy()
    vi.mocked(api.estimateImageCost).mockResolvedValue({ estimable: false, basis: 'output_only', pricing_version: 'test', source: 'official' })
    rerender(<CostHint settings={{ ...TEST_SETTINGS, size: 'auto' }} n={1} />)
    await waitFor(() => expect(screen.getByText('预计输出费用：暂无法准确预估')).toBeTruthy())
    expect(screen.queryByText(/\$0\.00000/)).toBeNull()
  })

  it('预估接口失败保留不可预估提示，模型高清为单张', async () => {
    vi.mocked(api.estimateImageCost).mockRejectedValue(new Error('offline'))
    const { rerender } = render(<CostHint settings={TEST_SETTINGS} n={1} />)
    expect(await screen.findByText('预计输出费用：暂无法准确预估')).toBeTruthy()
    vi.mocked(api.estimateImageCost).mockResolvedValue(response)
    rerender(<CostHint settings={TEST_SETTINGS} n={1} operation="enhance_model" mode="enhance" />)
    expect(await screen.findByText('本次生成 1 张，预计输出费用约 $0.01000')).toBeTruthy()
  })
})

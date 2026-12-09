import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'

const fetchMock = vi.fn()

describe('标定修改表单', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('regionEditItem 和 markupEditItem 都不提交项目 size', async () => {
    await api.regionEditItem('i1', new Blob(['mask'], { type: 'image/png' }), '改色', 'low', {
      model: 'gpt-image-2.6-sunburst', size: '1536x1024', complexity: 'low',
    })
    await api.markupEditItem('i1', new Blob(['markup'], { type: 'image/png' }), [{ number: 1, instruction: '改色' }], 'low', {
      model: 'gpt-image-2.6-sunburst', size: '2048x2048', complexity: 'low',
    })

    const regionForm = fetchMock.mock.calls[0][1].body as FormData
    const markupForm = fetchMock.mock.calls[1][1].body as FormData
    expect(regionForm.get('size')).toBeNull()
    expect(markupForm.get('size')).toBeNull()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/items/i1/region-edit')
    expect(fetchMock.mock.calls[1][0]).toBe('/api/items/i1/markup-edit')
  })
})

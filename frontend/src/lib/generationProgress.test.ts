import { describe, expect, it } from 'vitest'
import { generationProgress } from './generationProgress'
import type { CanvasItem, GenerationJob } from '@/types'

const started = Date.parse('2026-01-01T00:00:00Z')
const item = {
  id: 'i1', project_id: 'p1', page_id: 'page1', asset_id: null, name: '', x: 0, y: 0,
  width: 1024, height: 1024, z: 1, status: 'generating', error: null,
  payload: { estimated_seconds: 20 }, created_at: '2026-01-01T00:00:00Z',
} as CanvasItem

function job(overrides: Partial<GenerationJob> = {}): GenerationJob {
  return {
    id: 'j1', project_id: 'p1', page_id: 'page1', kind: 'generate', status: 'running',
    item_ids: ['i1'], error: null, estimated_seconds: 20, started_at: '2026-01-01T00:00:00Z',
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...overrides,
  }
}

describe('预计生成进度', () => {
  it('排队时不计时也不显示百分比', () => {
    expect(generationProgress(item, job({ status: 'queued', started_at: null }), started + 100_000)).toEqual({ progress: 0, elapsed: 0, overtime: false, queued: true })
  })

  it('按 started_at 计算，刷新不归零', () => {
    expect(generationProgress(item, job(), started + 8_900).progress).toBe(44)
    expect(generationProgress(item, job(), started + 12_000).progress).toBe(60)
  })

  it('estimated+14.9 秒不提示，estimated+15 秒提示并停在 99%', () => {
    expect(generationProgress(item, job(), started + 34_900).overtime).toBe(false)
    const overtime = generationProgress(item, job(), started + 35_000)
    expect(overtime.overtime).toBe(true)
    expect(overtime.progress).toBe(99)
  })

  it('旧任务回退到元素创建时间，成功为 100%', () => {
    expect(generationProgress(item, job({ started_at: null }), started + 10_000).progress).toBe(50)
    expect(generationProgress(item, job({ status: 'succeeded' }), started + 90_000).progress).toBe(100)
  })
})

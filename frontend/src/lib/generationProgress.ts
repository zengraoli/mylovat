import type { CanvasItem, GenerationJob } from '@/types'

export const OVERTIME_GRACE_SECONDS = 15

export interface ProgressSnapshot {
  progress: number
  elapsed: number
  overtime: boolean
  queued: boolean
}

export function generationProgress(item: CanvasItem, job?: GenerationJob, now = Date.now()): ProgressSnapshot {
  if (job?.status === 'succeeded') return { progress: 100, elapsed: 0, overtime: false, queued: false }
  if (job?.status === 'queued') return { progress: 0, elapsed: 0, overtime: false, queued: true }
  const startedAt = job?.started_at || item.created_at
  const started = startedAt ? Date.parse(startedAt) : now
  const elapsed = Math.max(0, (now - started) / 1000)
  const estimated = Math.max(1, job?.estimated_seconds || item.payload?.estimated_seconds || 1)
  return {
    progress: Math.min(99, Math.floor((100 * elapsed) / estimated)),
    elapsed,
    overtime: elapsed >= estimated + OVERTIME_GRACE_SECONDS,
    queued: false,
  }
}

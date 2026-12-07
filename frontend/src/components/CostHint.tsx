import { useEffect, useState } from 'react'
import { api } from '@/api'
import type { CostEstimate, GenerationMode, ImageSettings } from '@/types'

export function useCostEstimate(settings: ImageSettings, n: number, operation = 'generate', enabled = true) {
  const [estimate, setEstimate] = useState<CostEstimate | null>(null)
  const [loading, setLoading] = useState(false)
  const key = JSON.stringify({ ...settings, n, operation })
  useEffect(() => {
    let active = true
    if (!enabled || !settings.model || !settings.size) {
      setEstimate(null)
      setLoading(false)
      return () => { active = false }
    }
    setLoading(true)
    Promise.resolve()
      .then(() => api.estimateImageCost({ ...settings, n, operation }))
      .then((result) => { if (active) setEstimate(result) })
      .catch(() => { if (active) setEstimate(null) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [key, enabled])
  return { estimate, loading }
}

function amount(estimate: CostEstimate | null): string | null {
  if (!estimate?.estimable || !estimate.min || !estimate.max) return null
  return estimate.min === estimate.max ? `$${estimate.min}` : `$${estimate.min}～$${estimate.max}`
}

export default function CostHint({ settings, n, operation = 'generate', mode = 'image' }: {
  settings: ImageSettings
  n: number
  operation?: string
  mode?: GenerationMode | 'enhance'
}) {
  const { estimate, loading } = useCostEstimate(settings, n, operation)
  const value = amount(estimate)
  let text: string
  if (loading && !estimate) text = '正在预估输出费用…'
  else if (!value) text = mode === 'agent' ? '单次出图预计费用：暂无法准确预估' : '预计输出费用：暂无法准确预估'
  else if (mode === 'agent') text = `单次出图预计 ${value}，实际取决于 Agent 调用次数`
  else if (mode === 'enhance') text = `本次生成 1 张，预计输出费用约 ${value}`
  else text = `预计输出费用：约 ${value}／本次 ${n} 张`
  return (
    <div className="text-xs leading-5 text-muted-foreground" aria-live="polite">
      <p>{text}</p>
      <p className="text-dim">仅为图像输出估算，不含参考图和 Agent 费用，以实际账单为准</p>
    </div>
  )
}

import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, Copy, X } from 'lucide-react'
import type { ActualCost, CanvasItem, CostEstimate, ImageUsage } from '@/types'
import { useStore } from '@/store'
import { Button } from '@/components/ui/button'

const TOOL_LABELS: Record<string, string> = { quick: '快捷编辑', expand: '扩图改比例', remove_bg: '去背景', erase: '智能消除', region_edit: '选区修改', markup_edit: '圈选修改', enhance_model: '模型高清' }

function costText(cost?: CostEstimate): string {
  if (!cost) return '未记录'
  if (!cost.estimable || !cost.min || !cost.max) return '暂无法准确预估'
  return cost.min === cost.max ? `约 $${cost.min}` : `约 $${cost.min}～$${cost.max}`
}

export default function ImageInfoCard({ item, onClose, onSame }: { item: CanvasItem; onClose: () => void; onSame?: () => void }) {
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const capabilities = useStore((s) => s.capabilities)
  const asset = item.asset
  if (!asset) return null
  const params = asset.params || {}
  const usage = params.usage as ImageUsage | undefined
  const actualCost = params.actual_cost as ActualCost | undefined
  const requestedQuality = params.requested_quality ?? params.quality
  const rows: [string, string][] = [
    ['模型', capabilities?.models[params.model]?.label || params.model || '未记录'],
    ['质量', capabilities?.quality_labels[requestedQuality as string] || requestedQuality || '未记录'],
    ['尺寸', `${asset.width} × ${asset.height}`],
    ['来源', { uploaded: '上传', generated: '生成', edited: '改图' }[asset.source] || asset.source],
  ]
  if (params.complexity) rows.push(['复杂度', capabilities?.complexity_labels[params.complexity as string] || params.complexity])
  if (params.tool) rows.push(['改图工具', TOOL_LABELS[params.tool as string] || params.tool])
  if (params.n) rows.push(['数量', String(params.n)])

  return (
    <div className="w-[340px] max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-popover p-3 shadow-2xl" onKeyDown={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium">图片信息</span>
        <button aria-label="关闭图片信息" className="cursor-pointer text-muted-foreground hover:text-foreground" onClick={onClose}><X className="size-4" /></button>
      </div>
      <p className="mb-2 max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-panel p-2 text-sm text-muted-foreground">{asset.prompt || '这张图没有记录提示词（本地上传或本地处理）'}</p>
      {asset.prompt && (
        <Button variant="secondary" size="sm" className="mb-2 w-full" onClick={async () => {
          await navigator.clipboard.writeText(asset.prompt!)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}>{copied ? <Check /> : <Copy />} {copied ? '已复制' : '复制提示词'}</Button>
      )}
      <div className="space-y-1 text-sm">
        {rows.map(([key, value]) => <div key={key} className="flex justify-between gap-4"><span className="text-dim">{key}</span><span className="text-right text-muted-foreground">{value}</span></div>)}
      </div>
      <button className="mt-3 flex w-full cursor-pointer items-center justify-between rounded bg-panel2 px-2 py-1.5 text-xs text-muted-foreground" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
        详细参数与用量 {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </button>
      {expanded && (
        <div className="mt-2 space-y-1 border-t border-border pt-2 text-xs">
          <p className="flex justify-between gap-3"><span className="text-dim">请求尺寸</span><span>{params.requested_size || params.size || '未记录'}</span></p>
          <p className="flex justify-between gap-3"><span className="text-dim">比例</span><span>{params.ratio || '未记录'}</span></p>
          <p className="flex justify-between gap-3"><span className="text-dim">预计输出费用</span><span>{costText(params.cost_estimate)}</span></p>
          {actualCost ? (
            <p className="flex justify-between gap-3"><span className="text-dim">{actualCost.task_item_count > 1 ? `本任务 ${actualCost.task_item_count} 张合计` : actualCost.cost_status === 'partial' ? '已知费用' : '本次实际费用'}</span><span className="text-right">{actualCost.cost_usd === null ? '费用不完整' : `$${Number(actualCost.cost_usd).toFixed(6)} · ${Number(actualCost.credits).toFixed(2)} 积分`}</span></p>
          ) : params.model && <p className="flex justify-between gap-3"><span className="text-dim">本次实际费用</span><span>未记录</span></p>}
          <p className="flex justify-between gap-3"><span className="text-dim">输入 token</span><span>{usage?.input_tokens ?? '未记录'}</span></p>
          <p className="flex justify-between gap-3"><span className="text-dim">输出 token</span><span>{usage?.output_tokens ?? '未记录'}</span></p>
          <p className="flex justify-between gap-3"><span className="text-dim">总 token</span><span>{usage?.total_tokens ?? '未记录'}</span></p>
          {actualCost?.cost_status === 'partial' && <p className="pt-1 leading-5 text-[#F6C177]">完整 usage 缺失，仅显示可确认的已知费用。</p>}
          {actualCost?.cost_status === 'missing' && <p className="pt-1 leading-5 text-[#F6C177]">费用不完整：接口未返回完整 usage。</p>}
          {params.tool === 'markup_edit' && <p className="pt-1 leading-5 text-dim">圈选评论用于语义定位，不保证圈外像素完全不变。</p>}
          <p className="pt-1 leading-5 text-dim">估算仅含图像输出，不含输入和 Agent。实际费用由 usage 换算并记录，本版不扣费。</p>
        </div>
      )}
      {onSame && <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={onSame}><Copy />画同款</Button>}
    </div>
  )
}

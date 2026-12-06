import { useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import type { CanvasItem } from '@/types'
import { Button } from '@/components/ui/button'

export default function ImageInfoCard({ item, onClose }: { item: CanvasItem; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const asset = item.asset
  if (!asset) return null
  const params = asset.params || {}
  const rows: [string, string][] = [
    ['模型', params.model || '—'],
    ['质量', { auto: '自动', low: '低', medium: '中', high: '高' }[params.quality as string] || params.quality || '—'],
    ['尺寸', `${asset.width} × ${asset.height}`],
    ['来源', { uploaded: '上传', generated: '生成', edited: '改图' }[asset.source] || asset.source],
  ]
  if (params.tool) rows.push(['改图工具', { quick: '快捷编辑', expand: '扩图改比例', remove_bg: '去背景' }[params.tool as string] || params.tool])
  if (params.n) rows.push(['数量', String(params.n)])

  return (
    <div className="w-[320px] rounded-xl border border-border bg-popover p-3 shadow-2xl" onKeyDown={(e) => e.stopPropagation()}>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium">图片信息</span>
        <button className="cursor-pointer text-muted-foreground hover:text-foreground" onClick={onClose}>
          <X className="size-4" />
        </button>
      </div>
      <p className="mb-2 max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-panel p-2 text-sm text-muted-foreground">
        {asset.prompt || '这张图没有记录提示词（本地上传或本地处理）'}
      </p>
      {asset.prompt && (
        <Button
          variant="secondary"
          size="sm"
          className="mb-2 w-full"
          onClick={async () => {
            await navigator.clipboard.writeText(asset.prompt!)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <Check /> : <Copy />} {copied ? '已复制' : '复制提示词'}
        </Button>
      )}
      <div className="space-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <span className="text-dim">{k}</span>
            <span className="text-right text-muted-foreground">{v}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

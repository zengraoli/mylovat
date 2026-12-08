import { AlignLeft, ArrowLeftRight, ArrowUpDown, ChevronDown, Combine, Download, Grid2X2, Group, Ungroup } from 'lucide-react'
import type { CanvasItem } from '@/types'
import type { Alignment, Distribution } from '@/lib/canvasLayout'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

interface Props {
  items: CanvasItem[]
  fontSize: number
  busy: boolean
  onTidy: () => void
  onGroup: () => void
  onUngroup: () => void
  onMerge: () => void
  onAlign: (alignment: Alignment) => void
  onDistribute: (distribution: Distribution) => void
  onDownload: () => void
}

const alignments: { value: Alignment; label: string }[] = [
  { value: 'left', label: '左对齐' },
  { value: 'horizontal-center', label: '水平居中' },
  { value: 'right', label: '右对齐' },
  { value: 'top', label: '顶对齐' },
  { value: 'vertical-center', label: '垂直居中' },
  { value: 'bottom', label: '底对齐' },
]

export default function MultiSelectionTools({ items, fontSize, busy, onTidy, onGroup, onUngroup, onMerge, onAlign, onDistribute, onDownload }: Props) {
  const groupIds = new Set(items.map((item) => item.group_id).filter(Boolean))
  const completeGroup = items.length > 1 && groupIds.size === 1 && items.every((item) => item.group_id === [...groupIds][0])
  const locked = items.some((item) => item.locked)
  const mutationTitle = locked ? '所选图片包含锁定项，请先解锁' : undefined
  const buttonClass = 'flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded px-2 py-1.5 text-muted-foreground hover:bg-card hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div className="flex w-max items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-xl" style={{ fontSize }} onKeyDown={(event) => event.stopPropagation()}>
      <button title={mutationTitle} className={buttonClass} disabled={busy || locked} onClick={onTidy}><Grid2X2 className="size-3.5" />自动整理</button>
      <button title={mutationTitle} className={buttonClass} disabled={busy || locked || items.length < 2} onClick={completeGroup ? onUngroup : onGroup}>
        {completeGroup ? <Ungroup className="size-3.5" /> : <Group className="size-3.5" />}{completeGroup ? '解除编组' : '创建编组'}
      </button>
      <button title={mutationTitle} className={buttonClass} disabled={busy || locked || items.length < 2} onClick={onMerge}><Combine className="size-3.5" />合并图层</button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button title={mutationTitle} className={buttonClass} disabled={busy || locked || items.length < 2}><AlignLeft className="size-3.5" />对齐<ChevronDown className="size-3" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {alignments.map((alignment) => <DropdownMenuItem key={alignment.value} onSelect={() => onAlign(alignment.value)}>{alignment.label}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button title={mutationTitle} className={buttonClass} disabled={busy || locked || items.length < 3}><ArrowLeftRight className="size-3.5" />分布<ChevronDown className="size-3" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem disabled={items.length < 3} onSelect={() => onDistribute('horizontal')}><ArrowLeftRight />水平等间距</DropdownMenuItem>
          <DropdownMenuItem disabled={items.length < 3} onSelect={() => onDistribute('vertical')}><ArrowUpDown />垂直等间距</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button className={buttonClass} disabled={busy} onClick={onDownload}><Download className="size-3.5" />下载</button>
    </div>
  )
}

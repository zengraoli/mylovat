import { useEffect, useState } from 'react'
import { ReceiptText, Settings2, Type } from 'lucide-react'
import { api } from '@/api'
import type { UsageSummary } from '@/types'
import { readUiFontSize, saveUiFontSize, type UiFontSize } from '@/lib/uiFont'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { useProjects } from './ProjectsContext'

export default function SettingsDialog({ collapsed }: { collapsed: boolean }) {
  const { projects } = useProjects()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'interface' | 'usage'>('interface')
  const [fontSize, setFontSize] = useState<UiFontSize>(() => readUiFontSize())
  const [scope, setScope] = useState('all')
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || tab !== 'usage') return
    let cancelled = false
    setLoading(true)
    setError('')
    api.getUsageSummary(scope === 'all' ? undefined : scope)
      .then((result) => { if (!cancelled) setSummary(result) })
      .catch((reason: any) => { if (!cancelled) setError(reason?.message || '费用读取失败') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, tab, scope])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button aria-label="设置" title="设置" className={`flex w-full cursor-pointer items-center rounded-lg py-2 text-sm text-muted-foreground hover:bg-panel2 hover:text-foreground ${collapsed ? 'justify-center' : 'gap-2 px-3'}`}>
          <Settings2 className="size-4 shrink-0" />{!collapsed && '设置'}
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-[560px] overflow-y-auto">
        <DialogTitle>设置</DialogTitle>
        <DialogDescription>界面偏好保存在本机；费用来自服务端实际用量记录。</DialogDescription>
        <div className="mt-4 flex gap-1 rounded-lg bg-panel p-1">
          <button className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm ${tab === 'interface' ? 'bg-accent text-primary' : 'text-muted-foreground'}`} onClick={() => setTab('interface')}><Type className="size-4" />界面</button>
          <button className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm ${tab === 'usage' ? 'bg-accent text-primary' : 'text-muted-foreground'}`} onClick={() => setTab('usage')}><ReceiptText className="size-4" />费用</button>
        </div>
        {tab === 'interface' ? (
          <section className="mt-5">
            <h3 className="text-sm font-medium">界面字体</h3>
            <p className="mt-1 text-xs text-muted-foreground">立即生效，刷新和重启后保留；不改变图片像素、画布坐标或缩放比例。</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {([{ key: 'small', label: '小', pixels: 14 }, { key: 'standard', label: '标准', pixels: 16 }, { key: 'large', label: '大', pixels: 18 }] as const).map((option) => (
                <button
                  key={option.key}
                  aria-label={`界面字体-${option.label}`}
                  aria-pressed={fontSize === option.key}
                  className={`cursor-pointer rounded-lg border px-3 py-3 text-sm ${fontSize === option.key ? 'border-primary bg-accent text-primary' : 'border-border bg-panel text-muted-foreground hover:bg-card'}`}
                  onClick={() => setFontSize(saveUiFontSize(option.key))}
                >
                  <span className="block font-medium">{option.label}</span><span className="mt-1 block text-xs opacity-70">{option.pixels} px</span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm text-muted-foreground">统计范围
                <select aria-label="费用统计范围" value={scope} onChange={(event) => setScope(event.target.value)} className="ml-2 max-w-[240px] rounded border border-border bg-panel px-2 py-1.5 text-foreground">
                  <option value="all">全部项目</option>
                  {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
              <span className="text-xs text-dim">价格版本 {summary?.pricing_version || '…'}</span>
            </div>
            {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            {loading ? <p className="py-8 text-center text-sm text-muted-foreground">正在读取用量…</p> : summary && <div className="mt-4 space-y-2">
              {summary.categories.map((category) => <div key={category.key} className="rounded-lg border border-border bg-panel p-3">
                <div className="flex items-center justify-between gap-3"><span className="text-sm font-medium">{category.label}</span><span className="text-xs text-dim">{category.event_count} 次</span></div>
                <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm"><span>${Number(category.cost_usd).toFixed(6)}</span><span className="text-primary">{Number(category.credits).toFixed(2)} 积分</span></div>
                <p className="mt-1 text-xs text-dim">输入 {category.input_tokens} · 输出 {category.output_tokens} token{category.partial_count ? ` · ${category.partial_count} 次费用不完整` : ''}{category.unpriced_count ? ` · ${category.unpriced_count} 次未定价` : ''}</p>
              </div>)}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-accent p-3"><span className="text-sm">全部已知费用</span><span className="text-sm text-primary">${Number(summary.total.cost_usd).toFixed(6)} · {Number(summary.total.credits).toFixed(2)} 积分</span></div>
            </div>}
            <p className="mt-4 text-xs leading-5 text-dim">1 积分＝0.001 美元。DeepSeek 未确认价格单独计为未定价，不并入精确美元总额。本版仅记录，不扣余额、不拦截生成、不提供充值或支付。</p>
          </section>
        )}
        <div className="mt-5 flex justify-end"><Button variant="secondary" size="sm" onClick={() => setOpen(false)}>完成</Button></div>
      </DialogContent>
    </Dialog>
  )
}

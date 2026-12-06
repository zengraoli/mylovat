import { CheckCircle2, XCircle, X } from 'lucide-react'
import { useStore } from '@/store'

export default function Toasts() {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  return (
    <div className="pointer-events-none fixed left-1/2 top-4 z-[100] flex w-full max-w-lg -translate-x-1/2 flex-col gap-2 px-4">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm shadow-lg ${
            t.type === 'error' ? 'border-[#6A3944] bg-[#352328] text-[#FFB1B1]' : 'border-[#40513C] bg-[#263121] text-primary'
          }`}
        >
          {t.type === 'error' ? <XCircle className="mt-0.5 size-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" />}
          <span className="flex-1">{t.text}</span>
          <button className="cursor-pointer opacity-60 hover:opacity-100" onClick={() => dismiss(t.id)}>
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  )
}

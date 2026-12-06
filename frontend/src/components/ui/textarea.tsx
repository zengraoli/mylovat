import * as React from 'react'
import { cn } from '@/lib/utils'

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'flex w-full rounded-md border border-input bg-panel px-2.5 py-2 text-sm text-foreground placeholder:text-dim outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 resize-none',
        className,
      )}
      {...props}
    />
  )
}

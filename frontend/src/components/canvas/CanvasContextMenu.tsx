import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CanvasItem } from '@/types'
import { clampMenuPosition, mutationReason, selectionCapabilities, type CanvasCommand } from '@/lib/canvasMenu'

export type CanvasMenuAction = CanvasCommand | 'send' | 'annotate' | 'flip_h' | 'flip_v' | 'download'

interface Props {
  items: CanvasItem[]
  point: { x: number; y: number }
  canPaste: boolean
  onAction: (action: CanvasMenuAction) => void
  onClose: () => void
}

export default function CanvasContextMenu({ items, point, canPaste, onAction, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState(point)
  const [measured, setMeasured] = useState(false)
  const capabilities = selectionCapabilities(items)
  const allHidden = items.length > 0 && items.every((item) => item.hidden)
  const allLocked = items.length > 0 && items.every((item) => item.locked)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const update = () => setPosition(clampMenuPosition(point, {
      width: element.offsetWidth,
      height: element.offsetHeight,
    }, { width: window.innerWidth, height: window.innerHeight }))
    update()
    setMeasured(true)
    const first = element.querySelector<HTMLButtonElement>('[aria-disabled="false"]')
    first?.focus()
    window.addEventListener('resize', onClose)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', onClose, true)
    function outside(event: PointerEvent) {
      if (element?.contains(event.target as Node)) return
      onClose()
    }
    return () => {
      window.removeEventListener('resize', onClose)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', onClose, true)
    }
  }, [point, onClose])

  const lockedReason = capabilities.hasLocked ? '请先解锁所选图片' : undefined
  const groups: Array<Array<{ action: CanvasMenuAction; label: string; shortcut?: string; enabled: boolean; reason?: string; danger?: boolean }>> = [
    [
      { action: 'copy', label: '复制', shortcut: 'Ctrl+C', enabled: capabilities.canCopy, reason: '请先选择图片' },
      { action: 'cut', label: '剪切', shortcut: 'Ctrl+X', enabled: capabilities.canCut, reason: lockedReason },
      { action: 'paste', label: '粘贴', shortcut: 'Ctrl+V', enabled: canPaste, reason: '没有可粘贴的画布图片' },
      { action: 'duplicate', label: '创建副本', shortcut: 'Ctrl+D', enabled: capabilities.canDuplicate, reason: '请先选择图片' },
    ],
    [
      { action: 'move_up', label: '上移一层', shortcut: 'Ctrl+]', enabled: capabilities.canReorder, reason: mutationReason(capabilities) },
      { action: 'move_down', label: '下移一层', shortcut: 'Ctrl+[', enabled: capabilities.canReorder, reason: mutationReason(capabilities) },
      { action: 'bring_to_front', label: '移动至顶层', shortcut: ']', enabled: capabilities.canReorder, reason: mutationReason(capabilities) },
      { action: 'send_to_back', label: '移动至底层', shortcut: '[', enabled: capabilities.canReorder, reason: mutationReason(capabilities) },
    ],
    [{ action: 'send', label: '发送至对话', enabled: capabilities.canSend, reason: '请先选择图片' }],
    [
      { action: 'group', label: '创建编组', shortcut: 'Ctrl+G', enabled: capabilities.canGroup, reason: mutationReason(capabilities, 2) },
      { action: 'ungroup', label: '解除编组', shortcut: 'Ctrl+Shift+G', enabled: capabilities.canUngroup, reason: '请选择同一完整编组，并先解锁' },
      { action: 'tidy', label: '自动整理', shortcut: 'Shift+A', enabled: capabilities.canMutate && items.filter((item) => !item.hidden).length >= 2, reason: mutationReason(capabilities, 2) },
      { action: 'merge', label: '合并图层', shortcut: 'Ctrl+E', enabled: capabilities.canMerge, reason: mutationReason(capabilities, 2) },
    ],
    [
      { action: 'toggle-hidden', label: allHidden ? '显示图片' : '隐藏图片', shortcut: 'Ctrl+Shift+H', enabled: !capabilities.hasLocked, reason: '请先解锁，再调整显示状态' },
      { action: 'toggle-locked', label: allLocked ? '解锁图片' : '锁定图片', shortcut: 'Ctrl+Shift+L', enabled: true },
    ],
    [
      { action: 'annotate', label: '标定修改', enabled: items.length === 1 && capabilities.canMutate, reason: lockedReason || '请选择一张可见图片' },
      { action: 'flip_h', label: '水平翻转', enabled: items.length === 1 && capabilities.canMutate, reason: lockedReason || '请选择一张可见图片' },
      { action: 'flip_v', label: '垂直翻转', enabled: items.length === 1 && capabilities.canMutate, reason: lockedReason || '请选择一张可见图片' },
      { action: 'download', label: items.length > 1 ? '导出 ZIP' : '导出', enabled: capabilities.canExport, reason: '没有可导出的可见图片' },
    ],
    [{ action: 'delete', label: '删除', shortcut: 'Delete', enabled: items.length > 0 && !capabilities.hasLocked, reason: lockedReason, danger: true }],
  ]

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="画布图片菜单"
      className="fixed z-[80] w-64 rounded-xl border border-border bg-popover p-1.5 text-sm shadow-2xl"
      style={{ left: position.x, top: position.y, visibility: measured ? 'visible' : 'hidden' }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') { event.preventDefault(); onClose() }
      }}
    >
      {groups.map((group, groupIndex) => (
        <div key={groupIndex} className={groupIndex ? 'mt-1 border-t border-border pt-1' : ''}>
          {group.map((entry) => (
            <button
              key={entry.action}
              type="button"
              role="menuitem"
              aria-disabled={entry.enabled ? 'false' : 'true'}
              title={entry.enabled ? entry.label : entry.reason || '当前不可用'}
              className={`flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2.5 py-1.5 text-left ${entry.danger ? 'text-destructive' : 'text-foreground'} hover:bg-card aria-disabled:cursor-not-allowed aria-disabled:text-dim aria-disabled:hover:bg-transparent`}
              onClick={() => {
                if (!entry.enabled) return
                onClose()
                onAction(entry.action)
              }}
            >
              <span>{entry.label}</span>
              {entry.shortcut && <kbd className="text-[10px] font-normal text-dim">{entry.shortcut}</kbd>}
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  )
}

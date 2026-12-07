import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import MultiSelectionTools from './MultiSelectionTools'
import type { CanvasItem } from '@/types'

function item(id: string, groupId: string | null): CanvasItem {
  return { id, group_id: groupId } as CanvasItem
}

function renderTools(items: CanvasItem[]) {
  const props = {
    items, fontSize: 14, busy: false, onTidy: vi.fn(), onGroup: vi.fn(), onUngroup: vi.fn(),
    onMerge: vi.fn(), onAlign: vi.fn(), onDistribute: vi.fn(), onDownload: vi.fn(),
  }
  render(<MultiSelectionTools {...props} />)
  return props
}

describe('多图工具栏', () => {
  it('完整编组显示解除编组，两张时禁用分布', () => {
    const props = renderTools([item('a', 'g'), item('b', 'g')])
    expect((screen.getByRole('button', { name: '分布' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '解除编组' }))
    expect(props.onUngroup).toHaveBeenCalledOnce()
  })

  it('编组加散图可创建新编组，三张可分布', () => {
    const props = renderTools([item('a', 'g'), item('b', 'g'), item('c', null)])
    expect((screen.getByRole('button', { name: '分布' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '创建编组' }))
    fireEvent.click(screen.getByRole('button', { name: '下载' }))
    expect(props.onGroup).toHaveBeenCalledOnce()
    expect(props.onDownload).toHaveBeenCalledOnce()
  })
})

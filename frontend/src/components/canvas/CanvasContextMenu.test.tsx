import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import CanvasContextMenu from './CanvasContextMenu'
import type { CanvasItem } from '@/types'

const item: CanvasItem = {
  id: 'i1', project_id: 'p', page_id: 'page', asset_id: 'a1', name: '图片', x: 0, y: 0,
  width: 100, height: 100, z: 0, group_id: null, hidden: false, locked: true,
  status: 'ready', error: null, payload: {},
}

describe('画布菜单行为', () => {
  it('锁定项显示不可用原因，解锁和复制仍可用', () => {
    render(<CanvasContextMenu items={[item]} point={{ x: 20, y: 20 }} canPaste={false} onAction={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('menuitem', { name: /剪切/ }).getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('menuitem', { name: /剪切/ }).getAttribute('title')).toContain('解锁')
    expect(screen.getByRole('menuitem', { name: /复制/ }).getAttribute('aria-disabled')).toBe('false')
    expect(screen.getByRole('menuitem', { name: /解锁图片/ }).getAttribute('aria-disabled')).toBe('false')
    expect(screen.getByRole('menuitem', { name: /粘贴/ }).getAttribute('aria-disabled')).toBe('true')
  })

  it('Esc 和外部点击关闭，菜单操作只分发一次', () => {
    const close = vi.fn()
    const action = vi.fn()
    render(<CanvasContextMenu items={[{ ...item, locked: false }]} point={{ x: 20, y: 20 }} canPaste onAction={action} onClose={close} />)
    fireEvent.click(screen.getByRole('menuitem', { name: /复制/ }))
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith('copy')
    expect(close).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.pointerDown(document.body)
    expect(close).toHaveBeenCalledTimes(3)
  })
})

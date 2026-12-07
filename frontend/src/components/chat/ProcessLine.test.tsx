import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ProcessLine } from './ChatPanel'
import type { Message } from '@/types'

function thinking(summary?: string, live = false): Message {
  return {
    id: 'm1', project_id: 'p1', seq: 1, role: 'assistant', kind: 'process',
    content: { pkind: 'thinking', status: 'done', text: '思考完成', summary },
    created_at: '2026-01-01', _live: live,
  }
}

describe('Agent 思考摘要', () => {
  it('历史摘要默认收起，点击后展开', () => {
    render(<ProcessLine msg={thinking('采用暖色纸张质感。')} />)
    expect(screen.queryByText('采用暖色纸张质感。')).toBeNull()
    fireEvent.click(screen.getByText('思考完成'))
    expect(screen.getByText('采用暖色纸张质感。')).toBeTruthy()
  })

  it('本轮新摘要默认展开', () => {
    render(<ProcessLine msg={thinking('接下来直接生成一张。', true)} />)
    expect(screen.getByText('接下来直接生成一张。')).toBeTruthy()
  })

  it('没有摘要时只显示状态且不可展开', () => {
    render(<ProcessLine msg={thinking()} />)
    const button = screen.getByRole('button')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(button.textContent).toContain('思考完成')
  })
})

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import Composer from './Composer'
import { useStore } from '@/store'

 describe('对话输入框', () => {
  it('空页面使用稳定选择器并可正常渲染', () => {
    useStore.setState({ activePageId: null, itemsByPage: {}, selectedByPage: {}, references: [], chatRefIds: [], agentRunning: false })
    render(<Composer projectId="p1" />)
    expect(screen.getByPlaceholderText('说一句需求，或选中图片后说怎么改…')).toBeTruthy()
  })
})

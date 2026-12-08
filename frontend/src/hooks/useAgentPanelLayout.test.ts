import { beforeEach, describe, expect, it } from 'vitest'
import { clampAgentWidth, defaultAgentPanelLayout, readAgentPanelLayout } from './useAgentPanelLayout'

describe('Agent 侧栏布局', () => {
  beforeEach(() => { window.innerWidth = 1440 })

  it('宽度限制在 320～640 并给画布保留空间', () => {
    expect(clampAgentWidth(100, 1440)).toBe(320)
    expect(clampAgentWidth(700, 1440)).toBe(640)
    expect(clampAgentWidth(620, 960)).toBe(480)
    expect(clampAgentWidth(360.4, 1440)).toBe(360)
  })

  it('损坏数据回退默认，版本化数据恢复宽度与状态', () => {
    expect(readAgentPanelLayout('{bad', false)).toEqual(defaultAgentPanelLayout())
    expect(readAgentPanelLayout(JSON.stringify({ version: 99, width: 500 }), false)).toEqual(defaultAgentPanelLayout())
    const value = readAgentPanelLayout(JSON.stringify({ version: 1, width: 500, collapsed: false, maximized: true, previousWidth: 420 }), false)
    expect(value).toEqual({ width: 500, collapsed: false, maximized: true, previousWidth: 420 })
    expect(defaultAgentPanelLayout(true).collapsed).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { centeredFloatingLeft } from './floatingLayout'

describe('浮动面板水平定位', () => {
  it('空间充足时相对图片中心居中', () => {
    expect(centeredFloatingLeft(500, 300, 1200)).toBe(350)
  })

  it('靠近左边缘时保留左边距', () => {
    expect(centeredFloatingLeft(80, 300, 1200)).toBe(8)
  })

  it('靠近右边缘时保留右边距', () => {
    expect(centeredFloatingLeft(1100, 300, 1200)).toBe(892)
  })

  it('容器窄于面板时不再产生负边距', () => {
    expect(centeredFloatingLeft(100, 300, 250)).toBe(8)
  })
})

import { describe, expect, it } from 'vitest'
import { middlePanView, wheelView } from './canvasGestures'

const view = { x: 40, y: 60, scale: 0.5 }

 describe('画布滚轮与中键手势', () => {
  it('普通滚轮只平移，不改变缩放', () => {
    expect(wheelView(view, { deltaX: 3, deltaY: 24 }, { x: 100, y: 100 })).toEqual({ x: 37, y: 36, scale: 0.5 })
  })

  it('Shift 滚轮横向平移', () => {
    expect(wheelView(view, { deltaX: 0, deltaY: 30, shiftKey: true }, { x: 0, y: 0 })).toEqual({ x: 10, y: 60, scale: 0.5 })
  })

  it('Ctrl 与 Cmd 滚轮以鼠标位置为中心缩放', () => {
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const next = wheelView(view, { deltaX: 0, deltaY: -1, ...modifier }, { x: 140, y: 160 })
      expect(next.scale).toBeCloseTo(0.55)
      expect((140 - next.x) / next.scale).toBeCloseTo((140 - view.x) / view.scale)
      expect((160 - next.y) / next.scale).toBeCloseTo((160 - view.y) / view.scale)
    }
  })

  it('缩放保持 0.05 到 4 倍限制', () => {
    expect(wheelView({ ...view, scale: 4 }, { deltaX: 0, deltaY: -1, ctrlKey: true }, { x: 0, y: 0 }).scale).toBe(4)
    expect(wheelView({ ...view, scale: 0.05 }, { deltaX: 0, deltaY: 1, ctrlKey: true }, { x: 0, y: 0 }).scale).toBe(0.05)
  })

  it('中键拖动只修改位置且保留原比例', () => {
    expect(middlePanView(view, { x: 10, y: 20 }, { x: 70, y: 5 })).toEqual({ x: 100, y: 45, scale: 0.5 })
  })
})

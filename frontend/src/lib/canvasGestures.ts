import type { CanvasView } from '@/types'

export interface WheelGesture {
  deltaX: number
  deltaY: number
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
}

export function wheelView(view: CanvasView, event: WheelGesture, pointer: { x: number; y: number }): CanvasView {
  if (event.ctrlKey || event.metaKey) {
    const factor = event.deltaY > 0 ? 0.9 : 1.1
    const scale = Math.min(4, Math.max(0.05, view.scale * factor))
    const worldX = (pointer.x - view.x) / view.scale
    const worldY = (pointer.y - view.y) / view.scale
    return { scale, x: pointer.x - worldX * scale, y: pointer.y - worldY * scale }
  }
  if (event.shiftKey) {
    const delta = event.deltaX || event.deltaY
    return { ...view, x: view.x - delta }
  }
  return { ...view, x: view.x - event.deltaX, y: view.y - event.deltaY }
}

export function middlePanView(
  startView: CanvasView,
  startPointer: { x: number; y: number },
  currentPointer: { x: number; y: number },
): CanvasView {
  return {
    ...startView,
    x: startView.x + currentPointer.x - startPointer.x,
    y: startView.y + currentPointer.y - startPointer.y,
  }
}

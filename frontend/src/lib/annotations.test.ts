import { describe, expect, it, vi } from 'vitest'
import { addAnnotation, annotationComments, annotationPoint, annotationsReady, createMarkupBlob, deleteAnnotation, drawAnnotations, moveAnnotation, type AnnotationPoint } from './annotations'

function points(): AnnotationPoint[] {
  let result: AnnotationPoint[] = []
  result = addAnnotation(result, 100, 100, 400, 200, 'a')
  result = addAnnotation(result, 300, 100, 400, 200, 'b')
  return result.map((point, index) => ({ ...point, instruction: index ? '删除人物' : '花瓶改蓝' }))
}

describe('编号圈选与透明 markup', () => {
  it('显示坐标换算到原图，移动有边界约束，删除后连续重排', () => {
    expect(annotationPoint(60, 130, { left: 10, top: 80, width: 200, height: 100 }, 400, 200)).toEqual({ x: 100, y: 100 })
    let value = points()
    value = moveAnnotation(value, 'a', -20, 999, 400, 200)
    expect(value[0]).toMatchObject({ x: 0, y: 200, number: 1 })
    value = deleteAnnotation(value, 'a')
    expect(value).toHaveLength(1)
    expect(value[0]).toMatchObject({ id: 'b', number: 1 })
    expect(annotationComments(value)).toEqual([{ number: 1, instruction: '删除人物' }])
  })

  it('空说明禁止提交，resize 不改变原图坐标', () => {
    const value = points()
    expect(annotationsReady(value)).toBe(true)
    expect(annotationsReady([{ ...value[0], instruction: '  ' }])).toBe(false)
    expect(annotationPoint(110, 105, { left: 10, top: 80, width: 400, height: 200 }, 400, 200)).toEqual({ x: 100, y: 25 })
    expect(value[0].x).toBe(100)
  })

  it('markup 不绘制背景，圆圈编号与 comments 一致', async () => {
    const context = {
      clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn(),
      fillRect: vi.fn(), fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: '', textBaseline: '',
    }
    drawAnnotations(context as any, points(), 400, 200)
    expect(context.fillRect).not.toHaveBeenCalled()
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 400, 200)
    expect(context.fillText.mock.calls.map((call) => call[0])).toEqual(['1', '2'])
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as any)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })))
    const blob = await createMarkupBlob(points(), 400, 200)
    expect(blob.type).toBe('image/png')
    getContext.mockRestore()
  })
})

export interface AnnotationPoint {
  id: string
  number: number
  x: number
  y: number
  radius: number
  instruction: string
}

export const MAX_ANNOTATIONS = 20

export function annotationRadius(width: number, height: number) {
  return Math.max(8, Math.round(Math.min(width, height) * 0.055))
}

export function annotationPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  imageWidth: number,
  imageHeight: number,
) {
  return {
    x: Math.max(0, Math.min(imageWidth, (clientX - rect.left) * imageWidth / rect.width)),
    y: Math.max(0, Math.min(imageHeight, (clientY - rect.top) * imageHeight / rect.height)),
  }
}

export function addAnnotation(points: AnnotationPoint[], x: number, y: number, width: number, height: number, id: string): AnnotationPoint[] {
  if (points.length >= MAX_ANNOTATIONS) return points
  const radius = annotationRadius(width, height)
  return [...points, {
    id, number: points.length + 1,
    x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(height, y)), radius, instruction: '',
  }]
}

export function moveAnnotation(points: AnnotationPoint[], id: string, x: number, y: number, width: number, height: number): AnnotationPoint[] {
  return points.map((point) => point.id === id ? {
    ...point,
    x: Math.max(0, Math.min(width, x)),
    y: Math.max(0, Math.min(height, y)),
  } : point)
}

export function deleteAnnotation(points: AnnotationPoint[], id: string): AnnotationPoint[] {
  return points.filter((point) => point.id !== id).map((point, index) => ({ ...point, number: index + 1 }))
}

export function annotationsReady(points: AnnotationPoint[]) {
  return points.length > 0 && points.every((point) => point.instruction.trim().length > 0)
}

export function annotationComments(points: AnnotationPoint[]) {
  return points.map((point) => ({ number: point.number, instruction: point.instruction.trim() }))
}

export function drawAnnotations(context: CanvasRenderingContext2D, points: AnnotationPoint[], width: number, height: number) {
  context.clearRect(0, 0, width, height)
  for (const point of points) {
    context.beginPath()
    context.arc(point.x, point.y, point.radius, 0, Math.PI * 2)
    context.fillStyle = 'rgba(195,245,132,0.2)'
    context.fill()
    context.lineWidth = Math.max(3, point.radius * 0.09)
    context.strokeStyle = '#C3F584'
    context.stroke()
    context.beginPath()
    context.arc(point.x, point.y, point.radius * 0.48, 0, Math.PI * 2)
    context.fillStyle = '#C3F584'
    context.fill()
    context.fillStyle = '#17210F'
    context.font = `600 ${Math.max(10, point.radius * 0.58)}px sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(String(point.number), point.x, point.y)
  }
}

export async function createMarkupBlob(points: AnnotationPoint[], width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建透明标注层')
  drawAnnotations(context, points, width, height)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法生成透明标注层')), 'image/png')
  })
}

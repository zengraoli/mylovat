import { useEffect, useRef, useState } from 'react'
import { Group, Image as KImage, Rect, Text } from 'react-konva'
import Konva from 'konva'
import type { CanvasItem } from '@/types'
import { useImage } from './useImage'

const TOOL_LABELS: Record<string, string> = {
  quick: '正在快捷编辑',
  expand: '正在扩图改比例',
  remove_bg: '去背景中',
}

export default function GeneratingNode({ item, zoom }: { item: CanvasItem; zoom: number }) {
  const [elapsed, setElapsed] = useState(0)
  const blurUrl = item.payload?.blur_asset_id ? `/api/assets/${item.payload.blur_asset_id}/file` : null
  const blurImage = useImage(blurUrl)
  const imgRef = useRef<Konva.Image>(null)

  useEffect(() => {
    const start = Date.parse(item.created_at || '') || Date.now()
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [item.id])

  useEffect(() => {
    if (blurImage && imgRef.current) {
      imgRef.current.cache()
      imgRef.current.filters([Konva.Filters.Blur])
      imgRef.current.blurRadius(14)
    }
  }, [blurImage])

  const label = item.payload?.tool ? TOOL_LABELS[item.payload.tool] || '正在修改' : '生成中'
  const inverseZoom = 1 / Math.max(zoom, 0.05)

  return (
    <Group x={item.x} y={item.y}>
      {blurImage ? (
        <KImage ref={imgRef} image={blurImage} width={item.width} height={item.height} opacity={0.75} />
      ) : (
        <Rect width={item.width} height={item.height} fill="#171C22" cornerRadius={6} stroke="#35404B" strokeWidth={1} />
      )}
      <Rect width={item.width} height={item.height} fill="rgba(11,13,16,0.25)" cornerRadius={6} listening={false} />
      <Group
        x={item.width / 2}
        y={item.height / 2}
        scaleX={inverseZoom}
        scaleY={inverseZoom}
        listening={false}
      >
        <Rect x={-110} y={-24} width={220} height={48} fill="rgba(11,13,16,0.88)" cornerRadius={8} stroke="#35404B" strokeWidth={1} />
        <Text
          x={-110}
          y={-24}
          width={220}
          height={48}
          align="center"
          verticalAlign="middle"
          text={`${label} · ${elapsed}s`}
          fontSize={16}
          fill="#C3F584"
        />
      </Group>
    </Group>
  )
}

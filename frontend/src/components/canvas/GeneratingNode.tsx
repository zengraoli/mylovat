import { useEffect, useRef, useState } from 'react'
import { Group, Image as KImage, Rect, Text } from 'react-konva'
import Konva from 'konva'
import type { CanvasItem, GenerationJob } from '@/types'
import { generationProgress } from '@/lib/generationProgress'
import { useImage } from './useImage'

const TOOL_LABELS: Record<string, string> = {
  quick: '正在快捷编辑',
  expand: '正在扩图',
  remove_bg: '去背景中',
  erase: '正在智能消除',
  region_edit: '正在选区修改',
  markup_edit: '正在按编号标注修改',
  enhance_model: '正在生成模型高清新图',
}

export default function GeneratingNode({ item, job, zoom, clock = Date.now }: { item: CanvasItem; job?: GenerationJob; zoom: number; clock?: () => number }) {
  const [now, setNow] = useState(clock)
  const [showInfo, setShowInfo] = useState(false)
  const blurUrl = item.payload?.blur_asset_id ? `/api/assets/${item.payload.blur_asset_id}/file` : null
  const blurImage = useImage(blurUrl)
  const imgRef = useRef<Konva.Image>(null)

  useEffect(() => {
    const tick = () => setNow(clock())
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [item.id, job?.started_at, clock])

  useEffect(() => {
    if (blurImage && imgRef.current) {
      imgRef.current.cache()
      imgRef.current.filters([Konva.Filters.Blur])
      imgRef.current.blurRadius(14)
    }
  }, [blurImage])

  const snapshot = generationProgress(item, job, now)
  const label = item.payload?.tool ? TOOL_LABELS[item.payload.tool] || '正在修改' : '生成中'
  const statusText = snapshot.queued ? '排队中' : `${label} · ${snapshot.progress}%`
  const estimated = job?.estimated_seconds || item.payload?.estimated_seconds
  const inverseZoom = 1 / Math.max(zoom, 0.05)
  const cardHeight = snapshot.overtime ? 178 : 94
  const color = snapshot.overtime ? '#F6C177' : '#C3F584'

  return (
    <Group x={item.x} y={item.y}>
      {blurImage ? (
        <KImage ref={imgRef} image={blurImage} width={item.width} height={item.height} opacity={0.75} />
      ) : (
        <Rect width={item.width} height={item.height} fill="#171C22" cornerRadius={6} stroke="#35404B" strokeWidth={1} />
      )}
      <Rect width={item.width} height={item.height} fill="rgba(11,13,16,0.25)" cornerRadius={6} listening={false} />
      <Group x={item.width / 2} y={item.height / 2} scaleX={inverseZoom} scaleY={inverseZoom}>
        <Rect x={-145} y={-cardHeight / 2} width={290} height={cardHeight} fill="rgba(11,13,16,0.92)" cornerRadius={10} stroke={snapshot.overtime ? '#6A3944' : '#35404B'} strokeWidth={1} listening={false} />
        <Text x={-135} y={-cardHeight / 2 + 17} width={270} align="center" text={statusText} fontSize={17} fontStyle="600" fill={color} listening={false} />
        <Rect x={-120} y={-cardHeight / 2 + 49} width={240} height={6} fill="#29313A" cornerRadius={3} listening={false} />
        {!snapshot.queued && <Rect x={-120} y={-cardHeight / 2 + 49} width={240 * snapshot.progress / 100} height={6} fill={color} cornerRadius={3} listening={false} />}
        <Text
          x={-135}
          y={-cardHeight / 2 + 67}
          width={270}
          align="center"
          text={snapshot.queued ? `预计约 ${estimated || '—'} 秒 · 排队时不计时` : `预计约 ${estimated || '—'} 秒 · 估算进度  ⓘ`}
          fontSize={11}
          fill="#929DA8"
          onMouseEnter={() => setShowInfo(true)}
          onMouseLeave={() => setShowInfo(false)}
          onClick={() => setShowInfo((value) => !value)}
        />
        {snapshot.overtime && (
          <>
            <Text x={-132} y={-cardHeight / 2 + 98} width={264} align="center" text="生成时间比预期长，可能有问题，请检查网络或代理" fontSize={11} fill="#FF8E8E" lineHeight={1.35} listening={false} />
            <Text x={-132} y={-cardHeight / 2 + 139} width={264} align="center" text="仍在等待结果，不会自动重新出图" fontSize={11} fill="#929DA8" listening={false} />
          </>
        )}
        {showInfo && !snapshot.overtime && (
          <Group x={-130} y={cardHeight / 2 + 8}>
            <Rect width={260} height={34} fill="#171C22" cornerRadius={6} stroke="#35404B" />
            <Text x={10} y={10} width={240} text="按尺寸和质量估算，并非模型实时进度" fontSize={11} fill="#C3F584" listening={false} />
          </Group>
        )}
      </Group>
    </Group>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { Group, Image as KImage, Layer, Rect, Stage, Text, Transformer } from 'react-konva'
import Konva from 'konva'
import { Hand, ImagePlus, Maximize, Minus, MousePointer2, Plus, Redo2, Sparkles, Undo2, Upload } from 'lucide-react'
import { api } from '@/api'
import { defaultImageSettings, useStore, type Draft } from '@/store'
import type { CanvasItem, CanvasView, ImageSettings } from '@/types'
import { placeholderDimensions } from '@/lib/imageSettings'
import { middlePanView, wheelView } from '@/lib/canvasGestures'
import { expandSelectionForGroups, idsInMarquee, isEditableTarget, itemsInSelectionOrder, normalizeMarquee, type Point } from '@/lib/canvasSelection'
import { DEFAULT_ADJUST, type AdjustSettings } from '@/lib/imageAdjust'
import { alignItems, distributeItems, selectionBounds, tidyItems, type Alignment, type Distribution, type PositionChange } from '@/lib/canvasLayout'
import { ungroupSelectedItems } from '@/lib/ungroup'
import { useImage } from './useImage'
import GeneratingNode from './GeneratingNode'
import EraseEditor from './EraseEditor'
import GeneratePanel from './GeneratePanel'
import SelectionTools, { type EditMode } from './SelectionTools'
import MultiSelectionTools from './MultiSelectionTools'
import CenteredFloatingPanel from './CenteredFloatingPanel'
import ImageInfoCard from './ImageInfoCard'

type Tool = 'select' | 'pan' | 'generate'

interface Props {
  projectId: string
  pageId: string
  onUploadFiles: (files: File[]) => void
}

const EMPTY_ITEMS: CanvasItem[] = []
const EMPTY_SELECTION: string[] = []
const DEFAULT_VIEW: CanvasView = { x: 40, y: 40, scale: 0.5 }

function ImageNode({
  item,
  selected,
  draggable,
  adjust,
  nodeRef,
  onClick,
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  item: CanvasItem
  selected: boolean
  draggable: boolean
  adjust?: AdjustSettings | null
  nodeRef: (node: Konva.Image | null) => void
  onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void
  onDragStart: (e: Konva.KonvaEventObject<DragEvent>) => void
  onDragMove: (e: Konva.KonvaEventObject<DragEvent>) => void
  onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void
}) {
  const image = useImage(item.asset ? item.asset.url : null)
  const innerRef = useRef<Konva.Image | null>(null)
  useEffect(() => {
    const node = innerRef.current
    if (!node || !image) return
    if (!adjust) {
      node.clearCache()
      node.filters([])
      return
    }
    node.cache()
    node.filters([Konva.Filters.Brightness, Konva.Filters.Contrast, Konva.Filters.HSL])
    node.brightness(adjust.brightness)
    node.contrast(100 * Math.sqrt(adjust.contrast) - 100)
    node.saturation(Math.log2(adjust.saturation))
  }, [image, adjust])
  return (
    <KImage
      ref={(node) => {
        innerRef.current = node
        nodeRef(node)
      }}
      id={item.id}
      image={image || undefined}
      x={item.x}
      y={item.y}
      width={item.width}
      height={item.height}
      draggable={draggable}
      onClick={onClick}
      onTap={onClick as any}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      shadowColor="black"
      shadowBlur={selected ? 0 : 16}
      shadowOpacity={0.3}
      shadowOffsetY={6}
    />
  )
}

export default function CanvasBoard({ projectId, pageId, onUploadFiles }: Props) {
  const items = useStore((s) => s.itemsByPage[pageId] || EMPTY_ITEMS)
  const selectedIds = useStore((s) => s.selectedByPage[pageId] || EMPTY_SELECTION)
  const jobs = useStore((s) => s.jobs)
  const view = useStore((s) => s.viewsByPage[pageId] || DEFAULT_VIEW)
  const setPageView = useStore((s) => s.setView)
  const setSelection = useStore((s) => s.setSelection)
  const draft = useStore((s) => s.draft)
  const setDraft = useStore((s) => s.setDraft)
  const record = useStore((s) => s.record)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
  const toast = useStore((s) => s.toast)
  const project = useStore((s) => s.project)
  const capabilities = useStore((s) => s.capabilities)
  const updateImageSettings = useStore((s) => s.updateImageSettings)
  const reuseItem = useStore((s) => s.reuseItem)
  const imageSettings = project?.image_settings || defaultImageSettings(capabilities)

  const [tool, setTool] = useState<Tool>('select')
  const [isMiddlePanning, setIsMiddlePanning] = useState(false)
  const [size, setSize] = useState({ w: 800, h: 600 })
  const [mode, setMode] = useState<EditMode>(null)
  const [busy, setBusy] = useState(false)
  const [adjust, setAdjust] = useState<AdjustSettings>(DEFAULT_ADJUST)
  const [infoId, setInfoId] = useState<string | null>(null)
  const [pickRef, setPickRef] = useState(false)
  const [crop, setCrop] = useState<{ itemId: string; x: number; y: number; w: number; h: number } | null>(null)
  const [marquee, setMarquee] = useState<{ start: Point; current: Point; shift: boolean } | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const nodeRefs = useRef(new Map<string, Konva.Image>())
  const selectionRefs = useRef(new Map<string, Konva.Rect>())
  const trRef = useRef<Konva.Transformer>(null)
  const cropTrRef = useRef<Konva.Transformer>(null)
  const cropRectRef = useRef<Konva.Rect>(null)
  const dragSnapshot = useRef<Map<string, { x: number; y: number; width: number; height: number }>>(new Map())
  const fittedRef = useRef(false)
  const seenGenerating = useRef<Set<string>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)
  const middlePan = useRef<{ pointer: { x: number; y: number }; view: CanvasView } | null>(null)
  const suppressClick = useRef(false)
  const marqueeRef = useRef(marquee)
  marqueeRef.current = marquee

  const setView = useCallback((update: CanvasView | ((current: CanvasView) => CanvasView)) => {
    setPageView(pageId, update)
  }, [pageId, setPageView])

  const stopMiddlePan = useCallback(() => {
    if (!middlePan.current) return
    middlePan.current = null
    setIsMiddlePanning(false)
    setTimeout(() => { suppressClick.current = false }, 0)
  }, [])

  useEffect(() => {
    if (!isMiddlePanning) return
    const onMove = (event: MouseEvent) => {
      if (!middlePan.current) return
      setView(middlePanView(middlePan.current.view, middlePan.current.pointer, { x: event.clientX, y: event.clientY }))
    }
    const onUp = (event: MouseEvent) => {
      if (event.button === 1) stopMiddlePan()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', stopMiddlePan)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', stopMiddlePan)
    }
  }, [isMiddlePanning, setView, stopMiddlePan])

  useEffect(() => () => {
    middlePan.current = null
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const fitAll = useCallback(() => {
    const boxes = items.map((i) => ({ x: i.x, y: i.y, w: i.width, h: i.height }))
    if (draft) boxes.push({ x: draft.x, y: draft.y, w: draft.width, h: draft.height })
    if (!boxes.length) {
      setView({ x: 0, y: 0, scale: 0.5 })
      return
    }
    const minX = Math.min(...boxes.map((b) => b.x))
    const minY = Math.min(...boxes.map((b) => b.y))
    const maxX = Math.max(...boxes.map((b) => b.x + b.w))
    const maxY = Math.max(...boxes.map((b) => b.y + b.h))
    const scale = Math.min((size.w - 120) / (maxX - minX), (size.h - 160) / (maxY - minY), 1.5)
    setView({
      scale,
      x: (size.w - (maxX - minX) * scale) / 2 - minX * scale,
      y: (size.h - (maxY - minY) * scale) / 2 - minY * scale,
    })
  }, [items, draft, size])

  useEffect(() => {
    fittedRef.current = false
    setMode(null)
    setAdjust(DEFAULT_ADJUST)
    setInfoId(null)
    marqueeRef.current = null
    setMarquee(null)
  }, [pageId])

  useEffect(() => {
    if (!draft || !project?.image_settings) return
    const [width, height] = placeholderDimensions(project.image_settings.size)
    setDraft({ ...draft, ...project.image_settings, width, height })
  }, [project?.image_settings])

  useEffect(() => {
    if (!fittedRef.current && size.w > 0) {
      fittedRef.current = true
      fitAll()
    }
  }, [size, fitAll])

  // 出新图时画布自动移到占位框
  useEffect(() => {
    for (const it of items) {
      if (it.status === 'generating' && !seenGenerating.current.has(it.id)) {
        seenGenerating.current.add(it.id)
        setView((v) => ({
          ...v,
          x: size.w / 2 - (it.x + it.width / 2) * v.scale,
          y: size.h / 2 - (it.y + it.height / 2) * v.scale,
        }))
      }
    }
  }, [items, size])

  const selected = itemsInSelectionOrder(items, selectedIds)
  const single = selected.length === 1 ? selected[0] : null
  const infoItem = items.find((i) => i.id === infoId) || null

  useEffect(() => {
    if (trRef.current) {
      const nodes = selectedIds.map((id) => nodeRefs.current.get(id)).filter(Boolean) as Konva.Node[]
      trRef.current.nodes(mode ? [] : nodes)
    }
  }, [selectedIds, items, mode])

  useEffect(() => {
    if (crop && cropTrRef.current && cropRectRef.current) {
      cropTrRef.current.nodes([cropRectRef.current])
    }
  }, [crop])

  useEffect(() => {
    if (mode === 'crop' && single) {
      setCrop({ itemId: single.id, x: 0, y: 0, w: single.width, h: single.height })
    } else {
      setCrop(null)
    }
  }, [mode, single?.id])

  const focusCanvas = (checkActive = false) => {
    if (checkActive && isEditableTarget(document.activeElement)) return
    containerRef.current?.focus({ preventScroll: true })
  }

  const w2s = (x: number, y: number) => ({ x: x * view.scale + view.x, y: y * view.scale + view.y })
  const toolbarFontSize = Math.min(16, Math.max(13, Math.round(14 * Math.sqrt(view.scale))))
  const infoFontSize = Math.min(15, Math.max(12, Math.round(13 * Math.sqrt(view.scale))))

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault()
    const pointer = e.target.getStage()?.getPointerPosition() || { x: 0, y: 0 }
    setView((current) => wheelView(current, e.evt, pointer))
  }

  const onStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button === 1) {
      e.evt.preventDefault()
      e.cancelBubble = true
      suppressClick.current = true
      middlePan.current = {
        pointer: { x: e.evt.clientX, y: e.evt.clientY },
        view: { ...view },
      }
      setIsMiddlePanning(true)
      return
    }
    if (e.evt.button !== 0 || tool !== 'select' || mode || draft || isMiddlePanning || e.target !== e.target.getStage()) return
    const pointer = e.target.getStage()?.getPointerPosition()
    if (!pointer) return
    const start = { x: (pointer.x - view.x) / view.scale, y: (pointer.y - view.y) / view.scale }
    marqueeRef.current = { start, current: start, shift: e.evt.shiftKey }
    setMarquee(marqueeRef.current)
  }

  const onStageMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const current = marqueeRef.current
    if (!current) return
    const pointer = e.target.getStage()?.getPointerPosition()
    if (!pointer) return
    const next = { start: current.start, shift: current.shift, current: { x: (pointer.x - view.x) / view.scale, y: (pointer.y - view.y) / view.scale } }
    marqueeRef.current = next
    setMarquee(next)
  }

  const reloadPage = useCallback(async () => {
    const result = await api.getPageItems(projectId, pageId)
    useStore.getState().setItems(pageId, result.items)
  }, [projectId, pageId])

  const reportFailure = useCallback(async (error: any) => {
    toast(error?.message || '操作失败，请重试')
    try { await reloadPage() } catch { /* 保留当前画布并显示原始错误 */ }
  }, [reloadPage, toast])

  const snapshotSelected = () => {
    dragSnapshot.current = new Map(
      items.filter((i) => selectedIds.includes(i.id)).map((i) => [i.id, { x: i.x, y: i.y, width: i.width, height: i.height }]),
    )
  }

  const onImageDragStart = (_e: Konva.KonvaEventObject<DragEvent>, item: CanvasItem) => {
    const ids = item.group_id
      ? expandSelectionForGroups(items, [item.id])
      : selectedIds.includes(item.id) ? expandSelectionForGroups(items, selectedIds) : [item.id]
    setSelection(ids, pageId)
    dragSnapshot.current = new Map(
      items.filter((candidate) => ids.includes(candidate.id) && candidate.status === 'ready')
        .map((candidate) => [candidate.id, { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height }]),
    )
  }

  const onImageDragMove = (e: Konva.KonvaEventObject<DragEvent>, item: CanvasItem) => {
    const start = dragSnapshot.current.get(item.id)
    if (!start) return
    const dx = e.target.x() - start.x
    const dy = e.target.y() - start.y
    for (const [id, snapshot] of dragSnapshot.current) {
      if (id !== item.id) {
        const node = nodeRefs.current.get(id)
        if (node) node.position({ x: snapshot.x + dx, y: snapshot.y + dy })
      }
      const outline = selectionRefs.current.get(id)
      if (outline) outline.position({ x: snapshot.x + dx - 3, y: snapshot.y + dy - 3 })
    }
  }

  const applyPositions = useCallback(async (label: string, positions: PositionChange[], snapshots = items) => {
    const beforeById = new Map(snapshots.map((item) => [item.id, item]))
    const changes = positions.flatMap((position) => {
      const item = items.find((candidate) => candidate.id === position.id)
      const before = beforeById.get(position.id) || item
      if (!item || !before || (before.x === position.x && before.y === position.y)) return []
      const after = { ...item, x: position.x, y: position.y }
      return [{ id: item.id, before, after }]
    })
    if (!changes.length) return
    changes.forEach((change) => useStore.getState().upsertItem(change.after!))
    setBusy(true)
    try {
      const result = await api.batchUpdateItems(pageId, changes.map((change) => ({ id: change.id, x: change.after!.x, y: change.after!.y })))
      useStore.getState().setItems(pageId, result.items)
      record(label, changes)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }, [items, pageId, record, reportFailure])

  const onImageDragEnd = async (e: Konva.KonvaEventObject<DragEvent>, item: CanvasItem) => {
    const start = dragSnapshot.current.get(item.id)
    if (!start) return
    const dx = e.target.x() - start.x
    const dy = e.target.y() - start.y
    const beforeItems = items.map((candidate) => {
      const snapshot = dragSnapshot.current.get(candidate.id)
      return snapshot ? { ...candidate, ...snapshot } : candidate
    })
    const positions = [...dragSnapshot.current].map(([id, snapshot]) => ({ id, x: snapshot.x + dx, y: snapshot.y + dy }))
    await applyPositions('移动图片', positions, beforeItems)
    dragSnapshot.current.clear()
  }

  const onTransformEnd = async () => {
    const changes: { id: string; before: CanvasItem; after: CanvasItem }[] = []
    for (const id of selectedIds) {
      const node = nodeRefs.current.get(id)
      const item = items.find((i) => i.id === id)
      if (!node || !item) continue
      const before = dragSnapshot.current.get(id) || item
      const after = {
        ...item,
        x: node.x(),
        y: node.y(),
        width: Math.max(16, node.width() * node.scaleX()),
        height: Math.max(16, node.height() * node.scaleY()),
      }
      node.scaleX(1)
      node.scaleY(1)
      node.width(after.width)
      node.height(after.height)
      useStore.getState().upsertItem(after)
      changes.push({ id, before: { ...item, ...before }, after })
    }
    if (!changes.length) return
    setBusy(true)
    try {
      const result = await api.batchUpdateItems(pageId, changes.map(({ id, after }) => ({ id, x: after.x, y: after.y, width: after.width, height: after.height })))
      useStore.getState().setItems(pageId, result.items)
      record('缩放图片', changes)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const deleteSelected = async () => {
    const targets = items.filter((i) => selectedIds.includes(i.id) && i.status === 'ready')
    if (!targets.length || busy) return
    targets.forEach((item) => useStore.getState().removeItem(item.id, pageId))
    setSelection([], pageId)
    setBusy(true)
    try {
      await api.deleteItems(pageId, targets.map((item) => item.id))
      record('删除图片', targets.map((item) => ({ id: item.id, before: item, after: null })))
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const duplicateSelected = async () => {
    const targets = items.filter((i) => selectedIds.includes(i.id) && i.status === 'ready')
    if (!targets.length || busy) return
    setBusy(true)
    try {
      const result = await api.duplicateItems(pageId, targets.map((item) => item.id))
      result.items.forEach((copy) => useStore.getState().upsertItem(copy))
      record('复制图片', result.items.map((copy) => ({ id: copy.id, before: null, after: copy })))
      setSelection(result.items.map((copy) => copy.id), pageId)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const createSelectedGroup = async () => {
    if (selected.length < 2 || busy) return
    setBusy(true)
    try {
      const result = await api.createGroup(pageId, selected.map((item) => item.id))
      const beforeById = new Map(selected.map((item) => [item.id, item]))
      useStore.getState().setItems(pageId, result.items)
      const changes = selected.flatMap((item) => {
        const after = result.items.find((candidate) => candidate.id === item.id)
        return after ? [{ id: item.id, before: beforeById.get(item.id)!, after }] : []
      })
      record('创建编组', changes)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const ungroupSelected = async () => {
    const groupId = selected[0]?.group_id
    if (!groupId || busy) return
    setBusy(true)
    try {
      await ungroupSelectedItems(pageId, selected)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const mergeSelected = async () => {
    if (selected.length < 2 || busy) return
    const targets = [...selected]
    setBusy(true)
    try {
      const result = await api.mergeItems(pageId, targets.map((item) => item.id))
      targets.forEach((item) => useStore.getState().removeItem(item.id, pageId))
      useStore.getState().upsertItem(result.item)
      record('合并图层', [
        ...targets.map((item) => ({ id: item.id, before: item, after: null })),
        { id: result.item.id, before: null, after: result.item },
      ])
      setSelection([result.item.id], pageId)
      setMode(null)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const downloadSelected = async () => {
    if (!selected.length || busy) return
    setBusy(true)
    try {
      const blob = await api.downloadSelection(pageId, selected.map((item) => item.id))
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'mylovart-selection.zip'
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      await reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement
    if (isEditableTarget(target)) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setSelection(items.filter((item) => item.status === 'ready' && item.asset).map((item) => item.id), pageId)
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      deleteSelected()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      duplicateSelected()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault()
      undo(pageId)
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault()
      redo(pageId)
    } else if (e.key === 'Escape') {
      setMarquee(null)
      setSelection([], pageId)
      changeMode(null)
      setDraft(null)
      setTool('select')
      setPickRef(false)
    }
  }

  const placeDraft = (wx: number, wy: number) => {
    const [w, h] = placeholderDimensions(imageSettings.size)
    setDraft({ x: wx - w / 2, y: wy - h / 2, width: w, height: h, page_id: pageId, prompt: '', ...imageSettings, n: 1, reference_asset_ids: [] })
  }

  const finishMarquee = useCallback(() => {
    const current = marqueeRef.current
    if (!current) return
    const rect = normalizeMarquee(current.start, current.current)
    marqueeRef.current = null
    setMarquee(null)
    if (rect.width < 1 && rect.height < 1) return
    const picked = idsInMarquee(items, rect)
    const previous = useStore.getState().selectedByPage[pageId] || []
    setSelection(expandSelectionForGroups(items, current.shift ? Array.from(new Set([...previous, ...picked])) : picked), pageId)
    suppressClick.current = true
    setTimeout(() => { suppressClick.current = false }, 0)
  }, [items, pageId, setSelection])

  useEffect(() => {
    const onUp = () => finishMarquee()
    const cancel = () => {
      marqueeRef.current = null
      setMarquee(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel()
    }
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey)
      cancel()
    }
  }, [finishMarquee])

  const onStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (e.target !== e.target.getStage()) return
    if (tool === 'generate') {
      const stage = e.target.getStage()!
      const p = stage.getPointerPosition()!
      placeDraft((p.x - view.x) / view.scale, (p.y - view.y) / view.scale)
      setTool('select')
    } else {
      setSelection([], pageId)
      setMode(null)
      setInfoId(null)
    }
  }

  const onImageClick = (e: Konva.KonvaEventObject<MouseEvent>, item: CanvasItem) => {
    e.cancelBubble = true
    if (suppressClick.current || isMiddlePanning) return
    if (pickRef && item.asset_id && draft) {
      if (!draft.reference_asset_ids.includes(item.asset_id)) {
        setDraft({ ...draft, reference_asset_ids: [...draft.reference_asset_ids, item.asset_id] })
      }
      setPickRef(false)
      return
    }
    if (item.status !== 'ready') return
    const itemSelection = expandSelectionForGroups(items, [item.id])
    if (e.evt.shiftKey) {
      const remove = itemSelection.every((id) => selectedIds.includes(id))
      const next = remove ? selectedIds.filter((id) => !itemSelection.includes(id)) : Array.from(new Set([...selectedIds, ...itemSelection]))
      setSelection(next, pageId)
    } else {
      setSelection(itemSelection, pageId)
    }
    setMode(null)
    setInfoId(null)
  }

  const onSameStyle = (item: CanvasItem) => {
    if (!item.asset) return
    reuseItem(item).then((missingFields) => {
      if (missingFields) toast('历史图片缺少部分生成参数，未记录项沿用当前设置')
      document.getElementById('composer-input')?.focus()
    }).catch((error) => toast(error.message))
  }

  const applyCrop = () => {
    if (!crop || !single?.asset) return
    const sx = single.asset.width / single.width
    const sy = single.asset.height / single.height
    api
      .transformItem(single.id, {
        op: 'crop',
        x: Math.round(crop.x * sx),
        y: Math.round(crop.y * sy),
        w: Math.round(crop.w * sx),
        h: Math.round(crop.h * sy),
      })
      .then(() => setMode(null))
      .catch((err) => toast(err.message))
  }

  const changeMode = (next: EditMode) => {
    setMode(next)
    setAdjust(DEFAULT_ADJUST)
  }

  const draftScreen = draft ? w2s(draft.x, draft.y) : null
  const singleScreen = single ? w2s(single.x, single.y) : null
  const failedItems = items.filter((i) => i.status === 'failed')
  const multiBounds = selected.length > 1 ? selectionBounds(selected) : null
  const multiScreen = multiBounds ? w2s(multiBounds.x, multiBounds.y) : null

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-background outline-none"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseEnter={() => focusCanvas(true)}
      onMouseDown={(event) => { if (!isEditableTarget(event.target)) focusCanvas() }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        onUploadFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <Stage
        width={size.w}
        height={size.h}
        x={view.x}
        y={view.y}
        scaleX={view.scale}
        scaleY={view.scale}
        draggable={tool === 'pan' && !isMiddlePanning}
        onDragEnd={(e) => {
          if (!isMiddlePanning && e.target === e.target.getStage()) setView((v) => ({ ...v, x: e.target.x(), y: e.target.y() }))
        }}
        onWheel={onWheel}
        onMouseDown={onStageMouseDown}
        onMouseMove={onStageMouseMove}
        onMouseUp={finishMarquee}
        onClick={onStageClick}
        style={{ cursor: isMiddlePanning ? 'grabbing' : tool === 'pan' ? 'grab' : tool === 'generate' ? 'crosshair' : 'default' }}
      >
        <Layer>
          {items.map((item) =>
            item.status === 'ready' && item.asset ? (
              <ImageNode
                key={item.id}
                item={item}
                selected={selectedIds.includes(item.id)}
                adjust={mode === 'adjust' && single?.id === item.id ? adjust : null}
                draggable={tool === 'select' && !isMiddlePanning && !mode && !draft && !busy}
                nodeRef={(node) => {
                  if (node) nodeRefs.current.set(item.id, node)
                  else nodeRefs.current.delete(item.id)
                }}
                onClick={(e) => onImageClick(e, item)}
                onDragStart={(e) => onImageDragStart(e, item)}
                onDragMove={(e) => onImageDragMove(e, item)}
                onDragEnd={(e) => onImageDragEnd(e, item)}
              />
            ) : item.status === 'generating' ? (
              <GeneratingNode key={item.id} item={item} job={Object.values(jobs).find((job) => job.item_ids.includes(item.id))} zoom={view.scale} />
            ) : (
              <Group key={item.id} x={item.x} y={item.y}>
                <Rect width={item.width} height={item.height} fill="#171C22" cornerRadius={6} stroke="#6A3944" strokeWidth={2} dash={[8, 6]} />
                <Text x={12 / view.scale} y={12 / view.scale} text="生成失败" fontSize={16 / view.scale} fill="#FF8E8E" />
              </Group>
            ),
          )}
          {mode === 'adjust' && single && adjust.temperature !== 0 && (
            <Rect
              x={single.x}
              y={single.y}
              width={single.width}
              height={single.height}
              fill={adjust.temperature > 0 ? '#FF8A4C' : '#5A9CFF'}
              opacity={Math.abs(adjust.temperature) / 500}
              listening={false}
            />
          )}
          {selected.map((item) => (
            <Rect
              key={`sel-${item.id}`}
              ref={(node) => {
                if (node) selectionRefs.current.set(item.id, node)
                else selectionRefs.current.delete(item.id)
              }}
              x={item.x - 3}
              y={item.y - 3}
              width={item.width + 6}
              height={item.height + 6}
              stroke="#C3F584"
              strokeWidth={2}
              listening={false}
            />
          ))}
          <Transformer ref={trRef} rotateEnabled={false} flipEnabled={false} onTransformStart={snapshotSelected} onTransformEnd={onTransformEnd} />
          {marquee && (
            <Rect
              {...normalizeMarquee(marquee.start, marquee.current)}
              fill="rgba(195,245,132,0.10)"
              stroke="#C3F584"
              strokeWidth={1 / Math.max(view.scale, 0.05)}
              dash={[6 / Math.max(view.scale, 0.05), 4 / Math.max(view.scale, 0.05)]}
              listening={false}
            />
          )}
          {draft && (
            <Group x={draft.x} y={draft.y}>
              <Rect width={draft.width} height={draft.height} fill="#171C22" cornerRadius={8} stroke="#C3F584" strokeWidth={2} dash={[8, 6]} />
              <Text
                width={draft.width}
                height={draft.height}
                align="center"
                verticalAlign="middle"
                text={`出图占位框\n${draft.size === 'auto' ? '自动尺寸（结果返回后调整）' : `${draft.width}×${draft.height}`}`}
                fontSize={20 / view.scale}
                fill="#7F8C99"
                listening={false}
              />
            </Group>
          )}
          {crop && single && (
            <Group x={single.x} y={single.y}>
              <Rect ref={cropRectRef} x={crop.x} y={crop.y} width={crop.w} height={crop.h} stroke="#C3F584" strokeWidth={2} dash={[6, 4]} draggable
                onDragEnd={(e) => setCrop({ ...crop, x: e.target.x(), y: e.target.y() })}
                onTransformEnd={(e) => {
                  const node = e.target
                  setCrop({
                    ...crop,
                    x: node.x(),
                    y: node.y(),
                    w: Math.max(8, node.width() * node.scaleX()),
                    h: Math.max(8, node.height() * node.scaleY()),
                  })
                  node.scaleX(1)
                  node.scaleY(1)
                }}
              />
              <Transformer ref={cropTrRef} rotateEnabled={false} flipEnabled={false} />
            </Group>
          )}
        </Layer>
      </Stage>

      {mode === 'erase' && single && singleScreen && (
        <EraseEditor
          item={single}
          left={singleScreen.x}
          top={singleScreen.y}
          displayWidth={single.width * view.scale}
          displayHeight={single.height * view.scale}
          containerWidth={size.w}
          onClose={() => changeMode(null)}
          onToast={toast}
        />
      )}

      {items.length === 0 && !draft && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Sparkles className="size-8 text-primary" />
          <p className="text-sm">在左边说一句需求，或点击下方「出图」自己填提示词</p>
          <p className="text-sm text-dim">也可以直接拖入、粘贴图片</p>
        </div>
      )}

      {selected.length > 1 && multiBounds && multiScreen && !infoItem && (
        <CenteredFloatingPanel
          anchorX={multiScreen.x + multiBounds.width * view.scale / 2}
          top={Math.max(8, multiScreen.y - 48)}
          containerWidth={size.w}
        >
          <MultiSelectionTools
            items={selected}
            fontSize={toolbarFontSize}
            busy={busy}
            onTidy={() => applyPositions('自动整理', tidyItems(selected))}
            onGroup={createSelectedGroup}
            onUngroup={ungroupSelected}
            onMerge={mergeSelected}
            onAlign={(alignment: Alignment) => applyPositions('对齐图片', alignItems(selected, alignment))}
            onDistribute={(distribution: Distribution) => applyPositions('分布图片', distributeItems(selected, distribution))}
            onDownload={downloadSelected}
          />
        </CenteredFloatingPanel>
      )}

      {single && singleScreen && !infoItem && mode !== 'erase' && (
        <CenteredFloatingPanel
          anchorX={singleScreen.x + single.width * view.scale / 2}
          top={Math.max(8, singleScreen.y - 44 - (mode ? 8 : 0))}
          containerWidth={size.w}
        >
          <SelectionTools
            item={single}
            fontSize={toolbarFontSize}
            mode={mode}
            onMode={changeMode}
            onSame={() => onSameStyle(single)}
            onToast={toast}
            cropRect={crop ? { x: crop.x * (single.asset!.width / single.width), y: crop.y * (single.asset!.height / single.height), w: crop.w * (single.asset!.width / single.width), h: crop.h * (single.asset!.height / single.height) } : { x: 0, y: 0, w: 0, h: 0 }}
            onCropRect={(r) => {
              if (!crop || !single.asset) return
              const sx = single.width / single.asset.width
              const sy = single.height / single.asset.height
              setCrop({ ...crop, x: r.x * sx, y: r.y * sy, w: r.w * sx, h: r.h * sy })
            }}
            onCropApply={applyCrop}
            busy={busy}
            setBusy={setBusy}
            adjust={adjust}
            onAdjust={setAdjust}
          />
        </CenteredFloatingPanel>
      )}

      {single && singleScreen && mode !== 'erase' && (
        <button
          className="absolute z-10 cursor-pointer rounded border border-border bg-popover px-2 py-1 text-muted-foreground shadow"
          style={{ left: singleScreen.x, top: singleScreen.y + single.height * view.scale + 8, fontSize: infoFontSize }}
          onClick={() => setInfoId(infoId === single.id ? null : single.id)}
        >
          {single.name || '图片'} · {single.asset ? `${single.asset.width}×${single.asset.height}` : ''} · 信息
        </button>
      )}

      {infoItem && (
        <div className="absolute z-30" style={{ left: Math.max(8, w2s(infoItem.x, infoItem.y).x), top: Math.max(8, w2s(infoItem.x, infoItem.y).y + infoItem.height * view.scale + 36) }}>
          <ImageInfoCard item={infoItem} onClose={() => setInfoId(null)} onSame={() => onSameStyle(infoItem)} />
        </div>
      )}

      {draft && draftScreen && (
        <>
          <div
            className="absolute z-20"
            style={{ left: Math.max(8, Math.min(draftScreen.x, size.w - 372)), top: Math.max(8, Math.min(draftScreen.y + draft.height * view.scale + 12, size.h - 320)) }}
          >
            <GeneratePanel
              projectId={projectId}
              pageId={pageId}
              draft={draft}
              onChange={(d) => {
                const patch: Partial<ImageSettings> = {}
                for (const key of ['model', 'size', 'ratio', 'quality', 'complexity'] as const) {
                  if (d[key] !== draft[key]) patch[key] = d[key] as never
                }
                if (Object.keys(patch).length) updateImageSettings(patch)
                const [width, height] = placeholderDimensions(d.size)
                setDraft({ ...d, width, height })
              }}
              onClose={() => setDraft(null)}
              onPickFromCanvas={() => setPickRef(true)}
              onToast={toast}
            />
          </div>
          {pickRef && <div className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded bg-accent px-3 py-1.5 text-sm text-primary">点击画布上的一张图，加入参考图</div>}
        </>
      )}

      {failedItems.map((item) => {
        const p = w2s(item.x, item.y)
        return (
          <div key={`fail-${item.id}`} className="absolute z-20 w-64 rounded-lg border border-[#6A3944] bg-popover p-3 shadow-xl" style={{ left: Math.min(p.x, size.w - 270), top: Math.min(p.y + item.height * view.scale + 8, size.h - 140) }}>
            <p className="mb-2 text-sm text-[#FFB1B1]">{item.error || '生成失败'}</p>
            <div className="flex gap-1.5">
              {!item.payload?.moderation && (
                <button className="cursor-pointer rounded bg-card px-2 py-1 text-sm text-foreground" onClick={() => api.retryItem(item.id).catch((e) => toast(e.message))}>
                  重试
                </button>
              )}
              {item.payload?.prompt && (
                <button
                  className="cursor-pointer rounded bg-card px-2 py-1 text-sm text-primary"
                  onClick={() => {
                    setDraft({
                      x: item.x,
                      y: item.y,
                      width: item.width,
                      height: item.height,
                      page_id: pageId,
                      ...imageSettings,
                      prompt: item.payload.prompt || '',
                      model: item.payload.model || imageSettings.model,
                      size: item.payload.size || imageSettings.size,
                      ratio: item.payload.ratio || 'auto',
                      quality: item.payload.quality || 'auto',
                      complexity: item.payload.complexity ?? imageSettings.complexity,
                      n: item.payload.n || 1,
                      reference_asset_ids: item.payload.reference_asset_ids || [],
                    })
                    api.deleteItem(item.id).catch(() => {})
                  }}
                >
                  编辑提示词
                </button>
              )}
              <button className="cursor-pointer rounded px-2 py-1 text-sm text-muted-foreground" onClick={() => api.deleteItem(item.id).catch(() => {})}>
                移除
              </button>
            </div>
          </div>
        )
      })}

      <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
        {[
          { key: 'select', icon: MousePointer2, label: '选择' },
          { key: 'pan', icon: Hand, label: '拖动' },
          { key: 'generate', icon: Sparkles, label: '出图' },
        ].map((t) => (
          <button
            key={t.key}
            title={t.label}
            className={`cursor-pointer rounded-lg p-2 ${tool === t.key ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-card'}`}
            onClick={() => {
              if (t.key === 'generate' && draft) {
                setDraft(null)
                setTool('select')
              } else {
                setTool(t.key as Tool)
              }
            }}
          >
            <t.icon className="size-4" />
          </button>
        ))}
        <button title="上传图片" className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card" onClick={() => fileRef.current?.click()}>
          <Upload className="size-4" />
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { onUploadFiles(Array.from(e.target.files || [])); e.target.value = '' }} />
        <div className="mx-1 h-4 w-px bg-border" />
        <button title="撤销 (Ctrl+Z)" className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card" onClick={() => undo(pageId)}>
          <Undo2 className="size-4" />
        </button>
        <button title="重做 (Ctrl+Y)" className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card" onClick={() => redo(pageId)}>
          <Redo2 className="size-4" />
        </button>
        <button title="显示全部" className="cursor-pointer rounded-lg p-2 text-muted-foreground hover:bg-card" onClick={fitAll}>
          <Maximize className="size-4" />
        </button>
        <div className="mx-1 h-4 w-px bg-border" />
        <button className="cursor-pointer rounded-lg p-1.5 text-muted-foreground hover:bg-card" onClick={() => setView((v) => ({ ...v, scale: Math.max(0.05, v.scale / 1.2) }))}>
          <Minus className="size-3.5" />
        </button>
        <span className="w-12 text-center text-sm text-muted-foreground">{Math.round(view.scale * 100)}%</span>
        <button className="cursor-pointer rounded-lg p-1.5 text-muted-foreground hover:bg-card" onClick={() => setView((v) => ({ ...v, scale: Math.min(4, v.scale * 1.2) }))}>
          <Plus className="size-3.5" />
        </button>
      </div>

      {tool === 'generate' && !draft && (
        <div className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded bg-accent px-3 py-1.5 text-sm text-primary">在画布上点击，放置出图占位框</div>
      )}
      <div className="absolute bottom-4 right-4 z-10 flex items-center gap-1 text-sm text-dim">
        <ImagePlus className="size-3.5" /> {items.filter((i) => i.status === 'ready').length} 张图片
      </div>
    </div>
  )
}

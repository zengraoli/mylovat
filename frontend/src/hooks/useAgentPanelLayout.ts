import { useCallback, useEffect, useRef, useState } from 'react'

export const AGENT_PANEL_STORAGE_KEY = 'mylovart:agent-panel-layout:v1'
export const AGENT_PANEL_DEFAULT_WIDTH = 360

export interface AgentPanelLayout {
  width: number
  collapsed: boolean
  maximized: boolean
  previousWidth: number
}

export function clampAgentWidth(width: number, viewportWidth: number) {
  const maximum = Math.min(640, Math.max(320, viewportWidth - 480))
  return Math.min(maximum, Math.max(320, Math.round(width)))
}

export function defaultAgentPanelLayout(narrow = false): AgentPanelLayout {
  return { width: AGENT_PANEL_DEFAULT_WIDTH, collapsed: narrow, maximized: false, previousWidth: AGENT_PANEL_DEFAULT_WIDTH }
}

export function readAgentPanelLayout(value: string | null, narrow = false): AgentPanelLayout {
  const fallback = defaultAgentPanelLayout(narrow)
  if (!value) return fallback
  try {
    const parsed = JSON.parse(value)
    if (parsed?.version !== 1 || !Number.isFinite(parsed.width)) return fallback
    return {
      width: clampAgentWidth(parsed.width, window.innerWidth),
      collapsed: typeof parsed.collapsed === 'boolean' ? parsed.collapsed : fallback.collapsed,
      maximized: typeof parsed.maximized === 'boolean' ? parsed.maximized : false,
      previousWidth: Number.isFinite(parsed.previousWidth) ? clampAgentWidth(parsed.previousWidth, window.innerWidth) : clampAgentWidth(parsed.width, window.innerWidth),
    }
  } catch {
    return fallback
  }
}

export function useAgentPanelLayout() {
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth)
  const narrow = viewportWidth < 960
  const [layout, setLayout] = useState<AgentPanelLayout>(() => readAgentPanelLayout(localStorage.getItem(AGENT_PANEL_STORAGE_KEY), window.innerWidth < 960))
  const [dragging, setDragging] = useState(false)
  const dragPointer = useRef<number | null>(null)

  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth)
      setLayout((current) => ({ ...current, width: clampAgentWidth(current.width, window.innerWidth) }))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(AGENT_PANEL_STORAGE_KEY, JSON.stringify({ version: 1, ...layout }))
    } catch {}
  }, [layout])

  useEffect(() => {
    if (!dragging) return
    const previousCursor = document.body.style.cursor
    const previousSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousSelect
    }
  }, [dragging])

  useEffect(() => () => { dragPointer.current = null }, [])

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || window.innerWidth < 960) return
    event.preventDefault()
    dragPointer.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }, [])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointer.current !== event.pointerId) return
    setLayout((current) => ({ ...current, width: clampAgentWidth(event.clientX, window.innerWidth) }))
  }, [])

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointer.current !== event.pointerId) return
    dragPointer.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    setDragging(false)
  }, [])

  const resetWidth = useCallback(() => {
    setLayout((current) => ({ ...current, width: clampAgentWidth(AGENT_PANEL_DEFAULT_WIDTH, window.innerWidth) }))
  }, [])
  const toggleMaximized = useCallback(() => {
    setLayout((current) => current.maximized
      ? { ...current, maximized: false, width: current.previousWidth }
      : { ...current, maximized: true, previousWidth: current.width })
  }, [])
  const toggleCollapsed = useCallback(() => setLayout((current) => ({ ...current, collapsed: !current.collapsed, maximized: false })), [])

  return {
    ...layout,
    narrow,
    dragging,
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    resetWidth,
    toggleMaximized,
    toggleCollapsed,
  }
}

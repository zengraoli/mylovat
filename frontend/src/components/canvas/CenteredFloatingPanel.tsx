import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { centeredFloatingLeft } from '@/lib/floatingLayout'

interface Props {
  anchorX: number
  top: number
  containerWidth: number
  children: ReactNode
  className?: string
}

export default function CenteredFloatingPanel({ anchorX, top, containerWidth, children, className = 'absolute z-20 w-max' }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setWidth(element.getBoundingClientRect().width)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={className}
      style={{
        left: width ? centeredFloatingLeft(anchorX, width, containerWidth) : anchorX,
        top,
        visibility: width ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>
  )
}

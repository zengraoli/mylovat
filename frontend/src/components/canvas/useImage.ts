import { useEffect, useState } from 'react'

const cache = new Map<string, HTMLImageElement>()

export function useImage(url: string | null): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(url ? cache.get(url) || null : null)
  useEffect(() => {
    if (!url) {
      setImage(null)
      return
    }
    const cached = cache.get(url)
    if (cached) {
      setImage(cached)
      return
    }
    let cancelled = false
    const img = new window.Image()
    img.onload = () => {
      cache.set(url, img)
      if (!cancelled) setImage(img)
    }
    img.src = url
    return () => {
      cancelled = true
    }
  }, [url])
  return image
}

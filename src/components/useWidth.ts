'use client'
import { useEffect, useRef, useState } from 'react'

/** Largura observada do container, para desenhar SVG sem distorcer texto. */
export function useWidth<T extends HTMLElement>(inicial = 640) {
  const ref = useRef<T | null>(null)
  const [w, setW] = useState(inicial)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width)
      if (next > 0) setW(next)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { ref, width: w }
}

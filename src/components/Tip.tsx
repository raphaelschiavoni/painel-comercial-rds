'use client'
import { useState, type ReactNode } from 'react'

export interface TipState { x: number; y: number; node: ReactNode }

/** Tooltip flutuante compartilhado pelos graficos. */
export function useTip() {
  const [tip, setTip] = useState<TipState | null>(null)
  const show = (e: { clientX: number; clientY: number }, node: ReactNode) =>
    setTip({ x: e.clientX, y: e.clientY, node })
  const hide = () => setTip(null)
  return { tip, show, hide }
}

export function Tip({ tip }: { tip: TipState | null }) {
  if (!tip) return null
  // Desloca para nao ficar sob o cursor e evita estourar a direita da tela.
  const left = Math.min(tip.x + 14, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 260)
  return (
    <div className="tip" style={{ left, top: tip.y + 14 }}>
      {tip.node}
    </div>
  )
}

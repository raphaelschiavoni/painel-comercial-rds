'use client'
import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Largura observada do container, para desenhar SVG sem distorcer texto.
 *
 * O ref e de callback, nao `useRef` + `useEffect([])`, e isso e o ponto:
 * o grafico devolve "Sem dados no periodo" enquanto a primeira consulta nao
 * volta, entao a div medida ainda nao existe quando um efeito de montagem
 * rodaria. Com deps vazias ele rodava uma vez so, com `ref.current` nulo, e
 * nunca mais — o SVG ficava travado na largura inicial de 720px e furava a
 * tela no celular. O callback dispara de novo toda vez que o no entra ou sai.
 */
export function useWidth<T extends HTMLElement>(inicial = 640) {
  const [w, setW] = useState(inicial)
  const observador = useRef<ResizeObserver | null>(null)

  const ref = useCallback((el: T | null) => {
    observador.current?.disconnect()
    observador.current = null
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width)
      if (next > 0) setW(next)
    })
    ro.observe(el)
    observador.current = ro
  }, [])

  // Desmontar a tela inteira (trocar de rota, sair) tambem solta o observador.
  useEffect(() => () => observador.current?.disconnect(), [])

  return { ref, width: w }
}

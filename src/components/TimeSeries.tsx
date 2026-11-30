'use client'
import { useMemo, useState, type ReactNode } from 'react'
import { compacto, dataCurta } from '@/lib/format'
import { Tip, useTip } from './Tip'
import { useWidth } from './useWidth'

export interface Ponto {
  dia: string
  valor: number
  /** O conteudo da dica. Fica fora do componente de proposito: so quem chama
   *  sabe se o numero e dinheiro, pessoa ou porcentagem. */
  dica?: ReactNode
}

const M = { top: 12, right: 14, bottom: 26, left: 54 }
const ALTURA = 240

/**
 * Serie diaria: area + linha, com crosshair.
 * Uma unica medida no eixo — qualquer numero de apoio aparece so na dica,
 * nunca como segundo eixo. Faturamento e leads vivem em grandezas diferentes
 * (milhoes contra dezenas), entao sao dois graficos, nao duas linhas.
 */
export function TimeSeries({
  dados,
  cor = 'var(--series-1)',
  formatarEixo = compacto,
  rotulo = 'Serie por dia',
  id = 'ts',
}: {
  dados: Ponto[]
  cor?: string
  formatarEixo?: (n: number) => string
  rotulo?: string
  /** Unico na pagina: dois gradientes com o mesmo id fazem o segundo grafico
   *  pintar com a cor do primeiro. */
  id?: string
}) {
  const { ref, width } = useWidth<HTMLDivElement>(720)
  const { tip, show, hide } = useTip()
  const [ativo, setAtivo] = useState<number | null>(null)

  const w = Math.max(320, width)
  const iw = w - M.left - M.right
  const ih = ALTURA - M.top - M.bottom

  const { pontos, ticks, max } = useMemo(() => {
    const maxV = Math.max(1, ...dados.map((d) => d.valor))
    const passo = Math.pow(10, Math.floor(Math.log10(maxV)))
    const teto = Math.ceil(maxV / passo) * passo
    const n = Math.max(1, dados.length - 1)
    return {
      max: teto,
      pontos: dados.map((d, i) => ({
        ...d,
        x: M.left + (i / n) * iw,
        y: M.top + ih - (d.valor / teto) * ih,
      })),
      ticks: [0, 0.25, 0.5, 0.75, 1].map((t) => ({ v: teto * t, y: M.top + ih - t * ih })),
    }
  }, [dados, iw, ih])

  /**
   * Sabado e domingo sombreados. Muda a leitura do grafico: a queda que
   * parecia aleatoria vira o fim de semana, e o pico do meio da semana
   * aparece sozinho.
   *
   * Acima de ~10 semanas as faixas ficam mais estreitas que o espaco entre
   * elas e o fundo todo vira listra — ai e melhor nao desenhar nada.
   */
  const faixas = useMemo(() => {
    if (dados.length < 2 || dados.length > 70) return []
    const n = dados.length - 1
    const largura = iw / n
    const fs: { x: number; w: number }[] = []
    dados.forEach((d, i) => {
      // Meio-dia em UTC: longe das duas bordas do dia, entao o dia da semana
      // nao escorrega por fuso.
      const semana = new Date(`${d.dia}T12:00:00Z`).getUTCDay()
      if (semana !== 0 && semana !== 6) return
      const centro = M.left + (i / n) * iw
      const x = Math.max(M.left, centro - largura / 2)
      const fim = Math.min(M.left + iw, centro + largura / 2)
      if (fim > x) fs.push({ x, w: fim - x })
    })
    return fs
  }, [dados, iw])

  if (!dados.length) {
    return <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>Sem dados no periodo.</p>
  }

  const linha = pontos.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const area = `${linha} L ${pontos[pontos.length - 1].x.toFixed(1)} ${M.top + ih} L ${pontos[0].x.toFixed(1)} ${M.top + ih} Z`

  // Rotulos do eixo X: no maximo 8, sempre incluindo o ultimo dia.
  const passoX = Math.max(1, Math.ceil(pontos.length / 8))

  function mover(e: React.MouseEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - box.left
    let melhor = 0
    for (let i = 1; i < pontos.length; i++) {
      if (Math.abs(pontos[i].x - x) < Math.abs(pontos[melhor].x - x)) melhor = i
    }
    setAtivo(melhor)
    const p = pontos[melhor]
    show(e, (
      <>
        <div className="muted">{p.dia.split('-').reverse().join('/')}</div>
        {p.dica}
      </>
    ))
  }

  return (
    <div ref={ref} style={{ width: '100%' }}>
      <svg
        width={w} height={ALTURA} role="img"
        aria-label={rotulo}
        onMouseMove={mover}
        onMouseLeave={() => { setAtivo(null); hide() }}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={cor} stopOpacity="0.22" />
            <stop offset="100%" stopColor={cor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {faixas.map((f) => (
          <rect
            key={f.x} x={f.x} y={M.top} width={f.w} height={ih}
            fill="color-mix(in srgb, var(--ink) 5%, transparent)"
          />
        ))}

        {ticks.map((t) => (
          <g key={t.y}>
            <line x1={M.left} x2={w - M.right} y1={t.y} y2={t.y} stroke="var(--grid)" strokeWidth="1" />
            <text x={M.left - 8} y={t.y + 4} textAnchor="end" fontSize="10.5" fill="var(--ink-muted)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {formatarEixo(t.v)}
            </text>
          </g>
        ))}

        <path d={area} fill={`url(#${id}-fill)`} />
        <path d={linha} fill="none" stroke={cor} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

        {ativo !== null && (
          <>
            <line
              x1={pontos[ativo].x} x2={pontos[ativo].x} y1={M.top} y2={M.top + ih}
              stroke="var(--axis)" strokeWidth="1" strokeDasharray="3 3"
            />
            <circle
              cx={pontos[ativo].x} cy={pontos[ativo].y} r="5"
              fill={cor} stroke="var(--surface)" strokeWidth="2"
            />
          </>
        )}

        <line x1={M.left} x2={w - M.right} y1={M.top + ih} y2={M.top + ih} stroke="var(--axis)" strokeWidth="1" />

        {pontos.map((p, i) =>
          i % passoX === 0 || i === pontos.length - 1 ? (
            <text key={p.dia} x={p.x} y={ALTURA - 8} textAnchor="middle" fontSize="10.5" fill="var(--ink-muted)">
              {dataCurta(p.dia)}
            </text>
          ) : null,
        )}
      </svg>
      <Tip tip={tip} />
    </div>
  )
}

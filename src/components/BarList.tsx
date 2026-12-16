'use client'
import type { ReactNode } from 'react'
import { Tip, useTip } from './Tip'

export interface BarItem {
  chave: string | number
  rotulo: string
  valor: number
  /** Pedaco do valor desenhado em outra cor, encostado na base da barra.
   *  Serve para a barra dizer o total E a composicao ao mesmo tempo. */
  parte?: number
  detalhe?: string
  dica?: ReactNode
}

/**
 * Barras horizontais, uma serie so — sem legenda por definicao.
 * Extremidade arredondada em 4px, ancorada na linha de base a esquerda.
 */
export function BarList({
  itens,
  formatar,
  cor = 'var(--series-1)',
  corParte = 'var(--i-reserva)',
  larguraRotulo = 150,
  vazio = 'Sem dados no periodo.',
}: {
  itens: BarItem[]
  formatar: (n: number) => string
  cor?: string
  /** Cor do pedaco `parte`. */
  corParte?: string
  larguraRotulo?: number
  vazio?: string
}) {
  const { tip, show, hide } = useTip()
  const max = Math.max(1, ...itens.map((i) => i.valor))

  if (!itens.length) {
    return <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: '8px 0' }}>{vazio}</p>
  }

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {itens.map((i) => (
          <div
            key={i.chave}
            style={{ display: 'grid', gridTemplateColumns: `${larguraRotulo}px 1fr auto`, gap: 12, alignItems: 'center', cursor: 'default' }}
            onMouseMove={(e) => i.dica && show(e, i.dica)}
            onMouseLeave={hide}
          >
            <span
              style={{ fontSize: 13, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              title={i.rotulo}
            >
              {i.rotulo}
            </span>

            <div style={{ height: 14, background: 'color-mix(in srgb, var(--ink) 5%, transparent)', borderRadius: 4, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.max(i.valor > 0 ? 1.5 : 0, (i.valor / max) * 100)}%`,
                  height: '100%',
                  background: cor,
                  borderRadius: 4,
                  transition: 'width 320ms cubic-bezier(0.4, 0, 0.2, 1)',
                  // A barra inteira e o TOTAL; o pedaco mora dentro dela, nao
                  // ao lado, senao a leitura de "quanto foi o mes" se perde.
                  position: 'relative',
                  overflow: 'hidden',
                }}
              >
                {!!i.parte && i.valor > 0 && (
                  <span
                    style={{
                      position: 'absolute', inset: '0 auto 0 0',
                      width: `${Math.min(100, (i.parte / i.valor) * 100)}%`,
                      background: corParte,
                      transition: 'width 320ms cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                  />
                )}
              </div>
            </div>

            <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', color: 'var(--ink)', minWidth: 84, textAlign: 'right' }}>
              {formatar(i.valor)}
              {i.detalhe && (
                <span style={{ color: 'var(--ink-muted)', fontSize: 11.5, marginLeft: 6 }}>{i.detalhe}</span>
              )}
            </span>
          </div>
        ))}
      </div>
      <Tip tip={tip} />
    </>
  )
}

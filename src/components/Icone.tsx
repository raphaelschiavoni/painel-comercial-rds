/**
 * Conjunto fechado de icones de traco, desenhados em caixa 24x24.
 *
 * Tudo inline de proposito: o painel nao carrega fonte de icone nem pacote
 * de SVG, entao nao ha requisicao extra nem risco de o icone chegar depois
 * do numero e empurrar o cartao.
 */
export type NomeIcone =
  | 'dinheiro' | 'carrinho' | 'etiqueta' | 'calendario' | 'conversa'
  | 'gente' | 'grafico' | 'alerta' | 'porcento'
  | 'casa' | 'trofeu' | 'lista' | 'banco' | 'funil' | 'recarregar' | 'sair'
  | 'sol' | 'lua'

const TRACOS: Record<NomeIcone, string> = {
  dinheiro:   'M12 3v18 M16.5 7.5c0-1.7-2-2.8-4.5-2.8s-4.5 1-4.5 2.8c0 4 9 1.8 9 5.8 0 1.9-2 2.9-4.5 2.9s-4.5-1-4.5-2.9',
  carrinho:   'M3 4h2l2.4 10.6a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6 M10.2 19.3a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 1 0 0-2.3 M17.6 19.3a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 1 0 0-2.3',
  etiqueta:   'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0l-7-7A2 2 0 0 1 3 12.2V4.5A1.5 1.5 0 0 1 4.5 3h7.7a2 2 0 0 1 1.4.6l7 7a2 2 0 0 1 0 2.8z M7.5 7.5h.01',
  calendario: 'M3.5 8.5h17 M7 3.5v3 M17 3.5v3 M5.5 5.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2z M8 12.5h2 M14 12.5h2 M8 16.5h2 M14 16.5h2',
  conversa:   'M20.5 12a7.5 7.5 0 0 1-10.9 6.7L4 20.5l1.8-5.6A7.5 7.5 0 1 1 20.5 12z M8.5 11.5h7 M8.5 14.5h4',
  gente:      'M15.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H7a3.5 3.5 0 0 0-3.5 3.5V20 M9.5 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M20.5 20v-1.5a3.5 3.5 0 0 0-2.6-3.4 M15.5 3.7a3.5 3.5 0 0 1 0 6.8',
  grafico:    'M4 20h16 M4 20V4 M7.5 16.5l3.5-4.5 3 2.5 4.5-6',
  alerta:     'M12 3.5l9 15.5H3l9-15.5z M12 9.5v4.5 M12 17h.01',
  porcento:   'M7.4 7.2a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4 M16.6 13.4a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4 M18.5 5.5l-13 13',
  casa:       'M3.5 10.5L12 3.5l8.5 7 M5.5 9.5V20h13V9.5 M10 20v-5.5h4V20',
  trofeu:     'M8 4.5h8v5a4 4 0 0 1-8 0v-5z M8 5.5H5.5v2a3 3 0 0 0 3 3 M16 5.5h2.5v2a3 3 0 0 1-3 3 M12 13.5V17 M8.5 20.5h7',
  lista:      'M8.5 6.5h12 M8.5 12h12 M8.5 17.5h12 M4 6.5h.01 M4 12h.01 M4 17.5h.01',
  banco:      'M12 3.5c4.4 0 8 1.2 8 2.7s-3.6 2.8-8 2.8-8-1.3-8-2.8S7.6 3.5 12 3.5z M4 6.2v11.6c0 1.5 3.6 2.7 8 2.7s8-1.2 8-2.7V6.2 M4 12c0 1.5 3.6 2.8 8 2.8s8-1.3 8-2.8',
  funil:      'M3.5 5h17l-6.5 7.8V20l-4-2.2v-5z',
  recarregar: 'M20.5 12a8.5 8.5 0 1 1-2.6-6.1 M20.5 4v5h-5',
  sair:       'M15.5 7.5V5.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2 M10.5 12h10 M17.5 8.5l3 3.5-3 3.5',
  sol:        'M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8 M12 2.5v2 M12 19.5v2 M2.5 12h2 M19.5 12h2 M5.3 5.3l1.4 1.4 M17.3 17.3l1.4 1.4 M18.7 5.3l-1.4 1.4 M6.7 17.3l-1.4 1.4',
  lua:        'M20 13.4A8.2 8.2 0 0 1 10.6 4a8.2 8.2 0 1 0 9.4 9.4z',
}

export function Icone({ nome, tamanho = 24, traco = 1.7 }: { nome: NomeIcone; tamanho?: number; traco?: number }) {
  return (
    <svg
      width={tamanho} height={tamanho} viewBox="0 0 24 24" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth={traco} strokeLinecap="round" strokeLinejoin="round"
    >
      {TRACOS[nome].split(' M').map((d, i) => (
        <path key={i} d={i === 0 ? d : `M${d}`} />
      ))}
    </svg>
  )
}

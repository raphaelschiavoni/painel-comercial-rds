import { db } from './db'
import type { CanalRow, Filters } from './metrics'

/**
 * Metricas da venda online (Omnibees).
 *
 * O grao desta fonte e o MES. A planilha da Omnibees publica um total por
 * hotel por mes — nao existe linha de venda, nem atendente, nem contagem de
 * reservas. Entao aqui nao ha serie diaria, ranking nem ticket medio, e o
 * painel nao inventa nenhum dos tres.
 */

function all<T>(sql: string, params: (string | number)[]): T[] {
  return db().prepare(sql).all(...params) as T[]
}

function mesDe(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 7)
}

export interface JanelaMensal {
  /** Primeiro e ultimo mes que a janela escolhida encosta. */
  meses: { de: string; ate: string }
  /** A mesma janela esticada ate as bordas desses meses. */
  filtros: Filters
}

/**
 * Estica a janela escolhida ate meses inteiros.
 *
 * A venda online so existe fechada por mes: nao da para recortar "os ultimos 7
 * dias" dela sem ratear o mes por dia, o que seria numero inventado. Entao a
 * janela cresce ate as bordas dos meses que ela encosta, e o painel diz na
 * tela qual recorte esta valendo de verdade.
 *
 * Quando a fonte e a combinada, o atendimento usa ESTA MESMA janela esticada.
 * Comparar o mes inteiro da Omnibees com meio mes de atendimento faria a
 * participacao do online parecer maior do que e.
 */
export function janelaMensal(f: Filters): JanelaMensal {
  const de = mesDe(f.from)
  const ate = mesDe(f.to)
  const [a1, m1] = de.split('-').map(Number)
  const [a2, m2] = ate.split('-').map(Number)
  return {
    meses: { de, ate },
    filtros: {
      ...f,
      from: Math.floor(Date.UTC(a1, m1 - 1, 1, 0, 0, 0) / 1000),
      // Dia 0 do mes seguinte e o ultimo dia deste mes.
      to: Math.floor(Date.UTC(a2, m2, 0, 23, 59, 59) / 1000),
    },
  }
}

export interface MesOnline { mes: string; valor: number }

export function onlinePorMes(f: Filters): MesOnline[] {
  const { meses } = janelaMensal(f)
  return all<MesOnline>(
    `SELECT mes, COALESCE(SUM(valor), 0) AS valor
       FROM vendas_online WHERE mes >= ? AND mes <= ?
      GROUP BY mes ORDER BY mes`,
    [meses.de, meses.ate],
  )
}

/**
 * Faturamento online por hotel.
 *
 * Devolve o formato de dimensao que o painel ja desenha, mas sem contagem:
 * `vendas` e `conversas` ficam em zero porque a fonte nao tem esse numero, e
 * `ticketMedio` idem. Preencher com qualquer coisa aqui seria fabricar dado.
 */
export function onlinePorHotel(f: Filters): CanalRow[] {
  const { meses } = janelaMensal(f)
  const rows = all<{ hotel: string; valor: number }>(
    `SELECT hotel, COALESCE(SUM(valor), 0) AS valor
       FROM vendas_online WHERE mes >= ? AND mes <= ?
      GROUP BY hotel ORDER BY valor DESC`,
    [meses.de, meses.ate],
  )
  return rows.map((r, i) => ({
    id: i,
    nome: r.hotel,
    faturamento: r.valor,
    vendas: 0,
    conversas: 0,
    ticketMedio: 0,
  }))
}

export interface MesHotelOnline { mes: string; hotel: string; valor: number }

/** Matriz mes x hotel, do jeito que a planilha publica. */
export function onlinePorMesEHotel(f: Filters): MesHotelOnline[] {
  const { meses } = janelaMensal(f)
  return all<MesHotelOnline>(
    `SELECT mes, hotel, valor FROM vendas_online
      WHERE mes >= ? AND mes <= ? ORDER BY mes, hotel`,
    [meses.de, meses.ate],
  )
}

export function totalOnline(f: Filters): number {
  const { meses } = janelaMensal(f)
  const r = all<{ v: number }>(
    `SELECT COALESCE(SUM(valor), 0) AS v FROM vendas_online WHERE mes >= ? AND mes <= ?`,
    [meses.de, meses.ate],
  )[0]
  return r?.v ?? 0
}

export function statusOnline() {
  const r = all<{ linhas: number; meses: number; hoteis: number; primeiro: string | null; ultimo: string | null }>(
    `SELECT COUNT(*) AS linhas,
            COUNT(DISTINCT mes) AS meses,
            COUNT(DISTINCT hotel) AS hoteis,
            MIN(mes) AS primeiro,
            MAX(mes) AS ultimo
       FROM vendas_online`, [],
  )[0]
  return r ?? { linhas: 0, meses: 0, hoteis: 0, primeiro: null, ultimo: null }
}

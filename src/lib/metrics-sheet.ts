import { db } from './db'
import { nomesAtivos, saiu, type AgentRow, type CanalRow, type Filters, type Kpis, type MotivoRow, type SerieRow, type VendaRow } from './metrics'

/**
 * Mesmas metricas do modulo `metrics`, porem lidas da planilha de vendas.
 * A grao aqui e a VENDA (uma linha da planilha), nao a conversa — por isso
 * "conversas" vira contagem de conversas distintas envolvidas.
 */

/** Prefixo de rotulo -> hotel da rede. */
const HOTEIS: Record<string, string> = {
  cas: 'Campo dos Sonhos',
  cos: 'Colina dos Sonhos',
  pas: 'Parque dos Sonhos',
  pos: 'Portal dos Sonhos',
  tes: 'Terra dos Sonhos',
}

function iso(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10)
}

function where(f: Filters): { sql: string; params: (string | number)[] } {
  const parts = ['suspeita = 0', 'data_venda IS NOT NULL', 'data_venda >= ?', 'data_venda <= ?']
  const params: (string | number)[] = [iso(f.from), iso(f.to)]
  if (f.equipes?.length) {
    parts.push(`COALESCE(equipe, '(sem equipe)') IN (${f.equipes.map(() => '?').join(',')})`)
    params.push(...f.equipes)
  }
  return { sql: parts.join(' AND '), params }
}

function all<T>(sql: string, params: (string | number)[]): T[] {
  return db().prepare(sql).all(...params) as T[]
}

export function kpisPlanilha(f: Filters): Kpis {
  const w = where(f)
  const r = all<{ faturamento: number; vendas: number; conversas: number; reservas: number; sem_atend_valor: number; sem_atend_vendas: number }>(
    `SELECT COALESCE(SUM(valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT conversation_id) AS conversas,
            COUNT(DISTINCT CASE WHEN reserva IS NOT NULL AND reserva <> '' THEN reserva END) AS reservas,
            COALESCE(SUM(CASE WHEN atendente IS NULL THEN valor ELSE 0 END), 0) AS sem_atend_valor,
            SUM(CASE WHEN atendente IS NULL THEN 1 ELSE 0 END) AS sem_atend_vendas
       FROM sheet_sales WHERE ${w.sql}`,
    w.params,
  )[0]

  const suspeitas = all<{ n: number; v: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(valor), 0) AS v FROM sheet_sales WHERE suspeita = 1`, [],
  )[0]

  const vendas = r?.vendas ?? 0
  const faturamento = r?.faturamento ?? 0
  return {
    faturamento,
    vendas,
    ticketMedio: vendas ? faturamento / vendas : 0,
    // Na planilha so entram conversas que fecharam, entao "conversao" nao e
    // calculavel — devolvemos 0 e a interface esconde o cartao.
    conversas: r?.conversas ?? 0,
    // A planilha so registra quem fechou, entao nao ha denominador de leads.
    leads: 0,
    taxaConversao: 0,
    reservas: r?.reservas ?? 0,
    semAtendenteValor: r?.sem_atend_valor ?? 0,
    semAtendenteVendas: r?.sem_atend_vendas ?? 0,
    vendasSemValor: suspeitas?.n ?? 0,
    // A planilha so lista vendas fechadas, entao nao existe orcamento aqui.
    orcamentos: 0,
    orcamentosValor: 0,
  }
}

export function porAtendentePlanilha(f: Filters): AgentRow[] {
  const w = where(f)
  const rows = all<{ nome: string | null; faturamento: number; vendas: number; conversas: number }>(
    `SELECT atendente AS nome,
            COALESCE(SUM(valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT conversation_id) AS conversas
       FROM sheet_sales WHERE ${w.sql}
      GROUP BY atendente ORDER BY faturamento DESC`,
    w.params,
  )
  // Equipe predominante de cada atendente — parte do time terceirizado, entao
  // o nome sozinho nao diz de onde a venda veio.
  const equipes = new Map<string, string>()
  for (const e of all<{ nome: string | null; equipe: string | null }>(
    `SELECT atendente AS nome, equipe, SUM(valor) AS v
       FROM sheet_sales WHERE ${w.sql} AND atendente IS NOT NULL AND equipe IS NOT NULL
      GROUP BY atendente, equipe ORDER BY v DESC`,
    w.params,
  )) {
    if (e.nome && e.equipe && !equipes.has(e.nome)) equipes.set(e.nome, e.equipe)
  }

  const ativos = nomesAtivos()
  const total = rows.reduce((s, r) => s + r.faturamento, 0)
  return rows.map((r, i) => ({
    id: r.nome ? i + 1 : null,
    nome: r.nome ?? 'Sem atendente',
    equipe: r.nome ? (equipes.get(r.nome) ?? null) : null,
    saiu: saiu(r.nome ?? '', ativos),
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.conversas,
    ticketMedio: r.vendas ? r.faturamento / r.vendas : 0,
    taxaConversao: 0,
    participacao: total ? r.faturamento / total : 0,
  }))
}

export function porEquipePlanilha(f: Filters): CanalRow[] {
  const w = where(f)
  const rows = all<{ nome: string | null; faturamento: number; vendas: number; conversas: number }>(
    `SELECT equipe AS nome,
            COALESCE(SUM(valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT conversation_id) AS conversas
       FROM sheet_sales WHERE ${w.sql}
      GROUP BY equipe ORDER BY faturamento DESC`,
    w.params,
  )
  return rows.map((r, i) => ({
    id: i,
    nome: r.nome ?? 'Sem equipe',
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.conversas,
    ticketMedio: r.vendas ? r.faturamento / r.vendas : 0,
  }))
}

/** Faturamento por hotel, deduzido dos rotulos cas/cos/pas/pos/tes da conversa. */
export function porHotelPlanilha(f: Filters): CanalRow[] {
  const w = where(f)
  const rows = all<{ labels: string; valor: number }>(
    `SELECT labels, valor FROM sheet_sales WHERE ${w.sql}`, w.params,
  )
  const acc = new Map<string, { v: number; n: number }>()
  for (const r of rows) {
    let labels: string[] = []
    try { labels = JSON.parse(r.labels) as string[] } catch { /* linha sem rotulo */ }
    const hoteis = [...new Set(labels.map((l) => HOTEIS[l.toLowerCase()]).filter(Boolean))]
    const alvos = hoteis.length ? hoteis : ['Sem hotel no rotulo']
    // Venda marcada com dois hoteis entra nos dois; a soma por hotel pode
    // ultrapassar o faturamento total, e isso esta correto para essa leitura.
    for (const h of alvos) {
      const a = acc.get(h) ?? { v: 0, n: 0 }
      a.v += r.valor; a.n += 1; acc.set(h, a)
    }
  }
  return [...acc].sort((a, b) => b[1].v - a[1].v).map(([nome, a], i) => ({
    id: i, nome, faturamento: a.v, vendas: a.n, conversas: a.n,
    ticketMedio: a.n ? a.v / a.n : 0,
  }))
}

export function serieDiariaPlanilha(f: Filters): SerieRow[] {
  const w = where(f)
  return all<SerieRow>(
    `SELECT data_venda AS dia,
            COALESCE(SUM(valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT conversation_id) AS conversas
       FROM sheet_sales WHERE ${w.sql}
      GROUP BY dia ORDER BY dia`,
    w.params,
  )
}

/** No lugar dos motivos de nao-venda, a planilha rende o mix de perfil de estadia. */
export function perfisPlanilha(f: Filters): MotivoRow[] {
  const w = where(f)
  const rows = all<{ labels: string }>(`SELECT labels FROM sheet_sales WHERE ${w.sql}`, w.params)
  const acc = new Map<string, number>()
  for (const r of rows) {
    let labels: string[] = []
    try { labels = JSON.parse(r.labels) as string[] } catch { /* ignora */ }
    for (const l of labels) {
      if (!/^(alta|baixa)_/.test(l) && !/^pacote_/.test(l)) continue
      const nome = l.replace(/_/g, ' ').replace(/^pacote /, 'pacote: ')
      acc.set(nome, (acc.get(nome) ?? 0) + 1)
    }
  }
  return [...acc].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([motivo, total]) => ({ motivo, total }))
}

export function ultimasVendasPlanilha(f: Filters, limit = 40): VendaRow[] {
  const w = where(f)
  return all<VendaRow>(
    `SELECT COALESCE(conversation_id, 0) AS id,
            cliente AS contato,
            atendente,
            equipe AS canal,
            valor,
            reserva,
            data_venda AS quando,
            'venda' AS status
       FROM sheet_sales WHERE ${w.sql}
      ORDER BY data_venda DESC, valor DESC LIMIT ${Number(limit)}`,
    w.params,
  ) as unknown as VendaRow[]
}

/** Linhas que ficaram de fora dos totais e precisam de conferencia manual. */
export function aRevisar() {
  return all<{ id: string; cliente: string | null; atendente: string | null; valor: number; data_venda: string | null; url: string | null }>(
    `SELECT id, cliente, atendente, valor, data_venda, url
       FROM sheet_sales WHERE suspeita = 1 ORDER BY valor DESC LIMIT 20`, [],
  )
}

export function listaEquipes() {
  return all<{ id: number; name: string }>(
    `SELECT ROW_NUMBER() OVER (ORDER BY equipe) AS id, COALESCE(equipe, '(sem equipe)') AS name
       FROM sheet_sales WHERE equipe IS NOT NULL GROUP BY equipe ORDER BY equipe`, [],
  )
}

export function statusPlanilha() {
  const r = all<{ total: number; suspeitas: number; primeira: string | null; ultima: string | null }>(
    `SELECT COUNT(*) AS total,
            SUM(suspeita) AS suspeitas,
            MIN(data_venda) AS primeira,
            MAX(data_venda) AS ultima
       FROM sheet_sales`, [],
  )[0]
  return r ?? { total: 0, suspeitas: 0, primeira: null, ultima: null }
}

import { db } from './db'
import { mapaSaiu } from './identidade'
import type { AgentRow, CanalRow, Filters, Kpis, MotivoRow, SerieRow, VendaRow } from './metrics'

/**
 * Mesmas metricas do modulo `metrics`, porem lidas da planilha de vendas.
 *
 * Tudo sai da visao `vendas_planilha`, nao da tabela crua: e ela que traz o
 * nome do atendente ja unificado (a planilha escreve "Nicael" numa linha e
 * "Nicael Ometto" na outra) e a ORIGEM resolvida — RelayOn ou Rede dos Sonhos
 * — no lugar da coluna Equipe, que trocou de significado em abril de 2026.
 * Ver os comentarios das visoes em db.ts.
 *
 * O grao aqui e a VENDA (uma linha da planilha), nao a conversa — por isso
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

const SEM_ORIGEM = '(sem origem)'

function iso(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10)
}

function where(f: Filters): { sql: string; params: (string | number)[] } {
  const parts = ['suspeita = 0', 'data_venda IS NOT NULL', 'data_venda >= ?', 'data_venda <= ?']
  const params: (string | number)[] = [iso(f.from), iso(f.to)]
  if (f.equipes?.length) {
    parts.push(`COALESCE(origem, '${SEM_ORIGEM}') IN (${f.equipes.map(() => '?').join(',')})`)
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
       FROM vendas_planilha WHERE ${w.sql}`,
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
    // Isto e exclusivo da fonte Chatwoot.
    soChatwootVendas: 0,
    soChatwootValor: 0,
  }
}

export interface CoberturaRow { mes: string; vendas: number; comConversa: number }

/**
 * Quanto do mes e mensuravel.
 *
 * A taxa de conversao so faz sentido quando os dois lados falam do mesmo
 * universo: a venda sai da planilha, o lead sai da conversa do Chatwoot. Se a
 * conversa que gerou a venda nao esta no banco, a venda e contada e a pessoa
 * nao — e a divisao da numero maior que 100%, como deu em out/2026: 581
 * vendas para 52 leads.
 *
 * Esta consulta mede a sobreposicao: das vendas do mes, quantas tem conversa
 * conhecida. Serve de semaforo — abaixo de 90% o painel esconde a taxa em vez
 * de publicar um numero inventado.
 */
export function coberturaPorMes(f: Filters): CoberturaRow[] {
  const w = where(f)
  return all<CoberturaRow>(
    `SELECT substr(v.data_venda, 1, 7) AS mes,
            COUNT(*) AS vendas,
            SUM(CASE WHEN c.id IS NOT NULL THEN 1 ELSE 0 END) AS comConversa
       FROM vendas_planilha v
       LEFT JOIN conversations c ON c.id = v.conversation_id
      WHERE ${w.sql}
      GROUP BY mes ORDER BY mes`,
    w.params,
  )
}

export function porAtendentePlanilha(f: Filters): AgentRow[] {
  const w = where(f)
  const rows = all<{ nome: string | null; faturamento: number; vendas: number; conversas: number }>(
    `SELECT atendente AS nome,
            COALESCE(SUM(valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT conversation_id) AS conversas
       FROM vendas_planilha WHERE ${w.sql}
      GROUP BY atendente ORDER BY faturamento DESC`,
    w.params,
  )

  // Origem predominante de cada atendente no periodo. Parte da equipe e
  // terceirizada, entao o nome sozinho nao diz de onde a venda veio.
  const origens = new Map<string, string>()
  for (const e of all<{ nome: string | null; origem: string | null }>(
    `SELECT atendente AS nome, COALESCE(origem, '${SEM_ORIGEM}') AS origem
       FROM vendas_planilha WHERE ${w.sql} AND atendente IS NOT NULL
      GROUP BY atendente, COALESCE(origem, '${SEM_ORIGEM}')
      ORDER BY SUM(valor) DESC`,
    w.params,
  )) {
    if (e.nome && e.origem && !origens.has(e.nome)) origens.set(e.nome, e.origem)
  }

  const sairam = mapaSaiu()
  const total = rows.reduce((s, r) => s + r.faturamento, 0)
  return rows.map((r, i) => ({
    id: r.nome ? i + 1 : null,
    nome: r.nome ?? 'Sem atendente',
    equipe: r.nome ? (origens.get(r.nome) ?? null) : null,
    saiu: r.nome ? (sairam.get(r.nome) ?? false) : false,
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.conversas,
    ticketMedio: r.vendas ? r.faturamento / r.vendas : 0,
    taxaConversao: 0,
    participacao: total ? r.faturamento / total : 0,
  }))
}

/**
 * Faturamento por ORIGEM do atendimento: RelayOn (time terceirizado) ou Rede
 * dos Sonhos (equipe propria). Substitui o grafico por "equipe", que somava
 * duas taxonomias incompativeis — nome de hotel ate abril de 2026, origem
 * depois — e por isso nao dizia nada numa janela longa.
 */
export function porOrigemPlanilha(f: Filters): CanalRow[] {
  const w = where(f)
  const rows = all<{ nome: string | null; faturamento: number; vendas: number; conversas: number }>(
    `SELECT origem AS nome,
            COALESCE(SUM(valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT conversation_id) AS conversas
       FROM vendas_planilha WHERE ${w.sql}
      GROUP BY origem ORDER BY faturamento DESC`,
    w.params,
  )
  return rows.map((r, i) => ({
    id: i,
    nome: r.nome ?? SEM_ORIGEM,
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
    `SELECT labels, valor FROM vendas_planilha WHERE ${w.sql}`, w.params,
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
       FROM vendas_planilha WHERE ${w.sql}
      GROUP BY dia ORDER BY dia`,
    w.params,
  )
}

/** No lugar dos motivos de nao-venda, a planilha rende o mix de perfil de estadia. */
export function perfisPlanilha(f: Filters): MotivoRow[] {
  const w = where(f)
  const rows = all<{ labels: string }>(`SELECT labels FROM vendas_planilha WHERE ${w.sql}`, w.params)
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
            origem AS canal,
            valor,
            reserva,
            data_venda AS quando,
            'venda' AS status
       FROM vendas_planilha WHERE ${w.sql}
      ORDER BY data_venda DESC, valor DESC LIMIT ${Number(limit)}`,
    w.params,
  ) as unknown as VendaRow[]
}

/** Linhas que ficaram de fora dos totais e precisam de conferencia manual. */
export function aRevisar() {
  return all<{ id: string; cliente: string | null; atendente: string | null; valor: number; data_venda: string | null; url: string | null }>(
    `SELECT s.id, s.cliente, COALESCE(ip.nome, s.atendente) AS atendente, s.valor, s.data_venda, s.url
       FROM sheet_sales s
       LEFT JOIN identidades ip ON ip.chave = s.atendente
      WHERE s.suspeita = 1 ORDER BY s.valor DESC LIMIT 20`, [],
  )
}

/**
 * Meses em que a planilha praticamente nao preencheu a coluna Atendente.
 *
 * De janeiro a abril de 2026 a coluna ficou 99% vazia: R$ 5,8 milhoes sem dono.
 * Empilhar isso em "Sem atendente" e deixar o ranking de pe passa a impressao
 * de que os numeros de cada pessoa valem para o periodo todo — e nao valem.
 * O painel avisa qual mes esta furado em vez de fingir que esta completo.
 */
export function lacunasAtendente(f: Filters): string[] {
  const w = where(f)
  const rows = all<{ mes: string; tot: number; sem: number; valor: number }>(
    `SELECT substr(data_venda, 1, 7) AS mes,
            COUNT(*) AS tot,
            SUM(CASE WHEN atendente IS NULL THEN 1 ELSE 0 END) AS sem,
            COALESCE(SUM(CASE WHEN atendente IS NULL THEN valor ELSE 0 END), 0) AS valor
       FROM vendas_planilha WHERE ${w.sql}
      GROUP BY mes HAVING sem * 2 > tot ORDER BY mes`,
    w.params,
  )
  const MES = ['', 'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return rows.map((r) => {
    const [ano, m] = r.mes.split('-')
    const quanto = r.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
    return `${MES[Number(m)]}/${ano.slice(2)}: ${Math.round((r.sem / r.tot) * 100)}% das vendas sem atendente na planilha (${quanto})`
  })
}

/** Opcoes do filtro de origem. */
export function listaOrigens() {
  return all<{ id: number; name: string }>(
    `SELECT ROW_NUMBER() OVER (ORDER BY COALESCE(origem, '${SEM_ORIGEM}')) AS id,
            COALESCE(origem, '${SEM_ORIGEM}') AS name
       FROM vendas_planilha WHERE suspeita = 0
      GROUP BY COALESCE(origem, '${SEM_ORIGEM}')
      ORDER BY name`, [],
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

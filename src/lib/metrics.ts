import { db } from './db'
import { mapaSaiu } from './identidade'

/** Brasil nao tem mais horario de verao, entao o deslocamento e fixo. */
const TZ = process.env.TZ_OFFSET ?? '-3 hours'

/**
 * Nome do atendente.
 *
 * O `assignee` do Chatwoot fica vazio na maioria das conversas (72% do valor
 * vendido, na conferencia), mas a planilha sabe quem foi em ~81% desses casos.
 * Entao a planilha entra como segunda fonte de atribuicao, nunca sobrescrevendo
 * um responsavel que ja exista no Chatwoot.
 */
const ATENDENTE_BRUTO = 'COALESCE(a.name, c.assignee_name, v.atendente_planilha)'

/**
 * O nome bruto ainda nao serve para agrupar: a planilha escreve "Nicael" numa
 * linha e "Nicael Ometto" na outra, e o Chatwoot tem a terceira grafia. A
 * tabela `identidades` traduz toda grafia conhecida para um nome so — e e ela
 * que faz o ranking ter uma linha por pessoa. Ver identidade.ts.
 */
const ATENDENTE = `COALESCE(idp.nome, ${ATENDENTE_BRUTO})`

/**
 * O lado das VENDAS parte da visao `vendas`: uma linha por venda, nao por
 * conversa. Ver o comentario da visao em db.ts — e a correcao da falha que
 * perdia R$ 6,5 milhoes no acumulado e sobrava 11,7% nos 30 dias.
 *
 * O JOIN com `conversations` e LEFT de proposito: 673 vendas da planilha
 * apontam para conversas que nao estao no banco local (o historico do Chatwoot
 * so vai ate onde a sincronizacao alcancou). Com JOIN comum essas vendas
 * desapareceriam do faturamento.
 */
const BASE_VENDA = `
  FROM vendas v
  LEFT JOIN conversations c ON c.id = v.conversation_id
  LEFT JOIN agents a ON a.id = c.assignee_id
  LEFT JOIN inboxes i ON i.id = c.inbox_id
  LEFT JOIN identidades idp ON idp.chave = ${ATENDENTE_BRUTO}
`

/** O lado dos LEADS continua na conversa, que e o grao certo para demanda. */
const BASE = `
  FROM conversations c
  LEFT JOIN agents a ON a.id = c.assignee_id
  LEFT JOIN inboxes i ON i.id = c.inbox_id
`

/**
 * O que conta como lead.
 *
 * A demanda chega pela conversa, mas conversa nao e pessoa: havia 1,38 conversa
 * por contato, porque quem ja comprou volta a escrever. Lead = pessoa distinta
 * que procurou um canal comercial. Caixas de RH e Compras ficam de fora — quem
 * escreve ali quer vaga ou fornecer, nao hospedagem.
 */
const CAIXAS_NAO_COMERCIAIS = (process.env.CAIXAS_NAO_COMERCIAIS ?? 'RH,Compras')
  .split(',').map((s) => s.trim()).filter(Boolean)

const COMERCIAL = CAIXAS_NAO_COMERCIAIS.length
  ? `(i.name IS NULL OR NOT (${CAIXAS_NAO_COMERCIAIS.map((n) => `i.name LIKE '%${n.replace(/'/g, "''")}%'`).join(' OR ')}))`
  : '1 = 1'

const LEAD = `${COMERCIAL} AND c.contact_id IS NOT NULL`

export interface Filters {
  from: number
  to: number
  inboxIds: number[]
  agentIds: number[]
  /** created_at = quando a conversa nasceu; last_activity_at = quando foi mexida. */
  dateField: 'created_at' | 'last_activity_at'
  /** So usado pela fonte planilha: nomes de equipe. */
  equipes?: string[]
}

/** Recortes que nao dependem de data (canal, atendente). */
function recorte(f: Filters): { sql: string; params: (number | string)[] } {
  const parts: string[] = []
  const params: (number | string)[] = []
  if (f.inboxIds.length) {
    parts.push(`c.inbox_id IN (${f.inboxIds.map(() => '?').join(',')})`)
    params.push(...f.inboxIds)
  }
  if (f.agentIds.length) {
    parts.push(`COALESCE(c.assignee_id, 0) IN (${f.agentIds.map(() => '?').join(',')})`)
    params.push(...f.agentIds)
  }
  return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', params }
}

/**
 * Comeco do dia, em UTC, do instante dado.
 *
 * A planilha grava DATA, nao instante: a venda de hoje vale 00:00. Como o
 * recorte de periodo chega como instante ("agora menos 30 dias", meio da
 * tarde), comparar direto deixava a venda do primeiro dia da janela de fora na
 * aba Chatwoot e dentro na aba Planilha — as duas abas discordavam em ~20
 * vendas sem motivo nenhum. Alinhar ao dia faz as duas falarem do mesmo
 * periodo.
 */
function diaUTC(unix: number): number {
  return Math.floor(Date.parse(`${new Date(unix * 1000).toISOString().slice(0, 10)}T00:00:00Z`) / 1000)
}

/** Janela das VENDAS: pela data em que a venda aconteceu. */
function janelaVenda(f: Filters) {
  const r = recorte(f)
  return {
    sql: `v.quando BETWEEN ? AND ?${r.sql}`,
    params: [diaUTC(f.from), diaUTC(f.to) + 86399, ...r.params],
  }
}

/** Janela dos LEADS: pela data em que a conversa foi aberta. */
function janelaLead(f: Filters) {
  const r = recorte(f)
  return { sql: `c.created_at BETWEEN ? AND ?${r.sql}`, params: [f.from, f.to, ...r.params] }
}

function all<T>(sql: string, params: (number | string)[]): T[] {
  return db().prepare(sql).all(...params) as T[]
}

export interface Kpis {
  faturamento: number
  vendas: number
  ticketMedio: number
  conversas: number
  /** Pessoas distintas que procuraram um canal comercial no periodo. */
  leads: number
  taxaConversao: number
  reservas: number
  semAtendenteValor: number
  semAtendenteVendas: number
  vendasSemValor: number
  /** Conversas com valor preenchido mas sem o rotulo de venda: orcamento. */
  orcamentos: number
  orcamentosValor: number
  /** Venda ja marcada no Chatwoot que a planilha ainda nao registrou. */
  soChatwootVendas: number
  soChatwootValor: number
}

export function kpis(f: Filters): Kpis {
  const wv = janelaVenda(f)
  const v = all<{
    faturamento: number; vendas: number; reservas: number
    sem_atend_valor: number; sem_atend_vendas: number
    so_cw_vendas: number; so_cw_valor: number
  }>(
    `SELECT COALESCE(SUM(v.valor), 0)                                          AS faturamento,
            COUNT(*)                                                           AS vendas,
            COUNT(DISTINCT CASE WHEN v.reserva IS NOT NULL AND v.reserva <> '' THEN v.reserva END) AS reservas,
            COALESCE(SUM(CASE WHEN ${ATENDENTE} IS NULL THEN v.valor ELSE 0 END), 0) AS sem_atend_valor,
            SUM(CASE WHEN ${ATENDENTE} IS NULL THEN 1 ELSE 0 END)              AS sem_atend_vendas,
            SUM(CASE WHEN v.fonte = 'chatwoot' THEN 1 ELSE 0 END)              AS so_cw_vendas,
            COALESCE(SUM(CASE WHEN v.fonte = 'chatwoot' THEN v.valor ELSE 0 END), 0) AS so_cw_valor
     ${BASE_VENDA} WHERE ${wv.sql}`,
    wv.params,
  )[0]

  // Lead e orcamento se medem pela abertura da conversa, nao pela venda.
  const wl = janelaLead(f)
  const l = all<{ conversas: number; leads: number; sem_valor: number; orcamentos: number; orcamentos_valor: number }>(
    `SELECT COUNT(DISTINCT c.id)                                                AS conversas,
            COUNT(DISTINCT CASE WHEN ${LEAD} THEN c.contact_id END)             AS leads,
            SUM(CASE WHEN c.has_label_venda = 1 AND c.value <= 0 THEN 1 ELSE 0 END) AS sem_valor,
            SUM(CASE WHEN c.has_label_venda = 0 AND c.value > 0 THEN 1 ELSE 0 END)  AS orcamentos,
            COALESCE(SUM(CASE WHEN c.has_label_venda = 0 AND c.value > 0 THEN c.value ELSE 0 END), 0) AS orcamentos_valor
     ${BASE} WHERE ${wl.sql}`,
    wl.params,
  )[0]

  const vendas = v?.vendas ?? 0
  const faturamento = v?.faturamento ?? 0
  const leads = l?.leads ?? 0
  return {
    faturamento,
    vendas,
    ticketMedio: vendas ? faturamento / vendas : 0,
    conversas: l?.conversas ?? 0,
    leads,
    // Vendas sobre PESSOAS que procuraram, nao sobre conversas abertas.
    taxaConversao: leads ? vendas / leads : 0,
    reservas: v?.reservas ?? 0,
    semAtendenteValor: v?.sem_atend_valor ?? 0,
    semAtendenteVendas: v?.sem_atend_vendas ?? 0,
    vendasSemValor: l?.sem_valor ?? 0,
    orcamentos: l?.orcamentos ?? 0,
    orcamentosValor: l?.orcamentos_valor ?? 0,
    soChatwootVendas: v?.so_cw_vendas ?? 0,
    soChatwootValor: v?.so_cw_valor ?? 0,
  }
}

export interface AgentRow {
  id: number | null
  nome: string
  /** Time predominante do atendente. So a fonte planilha preenche. */
  equipe?: string | null
  /** true quando o nome veio da planilha, nao do responsavel do Chatwoot. */
  daPlanilha?: boolean
  /** true quando a pessoa nao e mais usuaria do Chatwoot (saiu da empresa). */
  saiu?: boolean
  faturamento: number
  vendas: number
  conversas: number
  ticketMedio: number
  taxaConversao: number
  participacao: number
}

export function porAtendente(f: Filters): AgentRow[] {
  const w = janelaVenda(f)
  const rows = all<{ nome: string | null; id: number | null; faturamento: number; vendas: number; conversas: number; so_planilha: number }>(
    `SELECT ${ATENDENTE} AS nome,
            MAX(c.assignee_id) AS id,
            COALESCE(SUM(v.valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT v.conversation_id) AS conversas,
            MIN(CASE WHEN c.assignee_id IS NULL THEN 1 ELSE 0 END) AS so_planilha
     ${BASE_VENDA} WHERE ${w.sql}
      GROUP BY ${ATENDENTE}
      ORDER BY faturamento DESC`,
    w.params,
  )
  const sairam = mapaSaiu()
  const total = rows.reduce((s, r) => s + r.faturamento, 0)
  return rows.map((r) => ({
    id: r.id,
    nome: r.nome ?? 'Sem atendente',
    daPlanilha: r.nome ? r.so_planilha === 1 : false,
    saiu: r.nome ? (sairam.get(r.nome) ?? false) : false,
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.conversas,
    ticketMedio: r.vendas ? r.faturamento / r.vendas : 0,
    taxaConversao: 0,
    participacao: total ? r.faturamento / total : 0,
  }))
}

export interface CanalRow {
  id: number | null
  nome: string
  faturamento: number
  vendas: number
  conversas: number
  ticketMedio: number
}

export function porCanal(f: Filters): CanalRow[] {
  const w = janelaVenda(f)
  const rows = all<{ id: number | null; nome: string | null; faturamento: number; vendas: number; conversas: number }>(
    `SELECT c.inbox_id AS id,
            i.name AS nome,
            COALESCE(SUM(v.valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT v.conversation_id) AS conversas
     ${BASE_VENDA} WHERE ${w.sql}
      GROUP BY c.inbox_id
      ORDER BY faturamento DESC`,
    w.params,
  )
  return rows.map((r) => ({
    id: r.id,
    // Venda cuja conversa nao esta no banco: o canal e desconhecido, e dizer
    // "Canal 0" seria inventar. O historico do Chatwoot so vai ate onde a
    // sincronizacao alcancou; a planilha vai mais longe.
    nome: r.nome ?? (r.id === null ? 'Fora do historico sincronizado' : `Canal ${r.id}`),
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.conversas,
    ticketMedio: r.vendas ? r.faturamento / r.vendas : 0,
  }))
}

export interface SerieRow { dia: string; faturamento: number; vendas: number; conversas: number }

export function serieDiaria(f: Filters): SerieRow[] {
  const w = janelaVenda(f)
  return all<SerieRow>(
    // A venda da planilha ja vem com o dia pronto (a planilha grava data, nao
    // instante); a do Chatwoot vem de um timestamp e precisa do fuso.
    `SELECT CASE WHEN v.fonte = 'planilha' THEN v.dia
                 ELSE date(v.quando, 'unixepoch', '${TZ}') END AS dia,
            COALESCE(SUM(v.valor), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT v.conversation_id) AS conversas
     ${BASE_VENDA} WHERE ${w.sql}
      GROUP BY dia ORDER BY dia`,
    w.params,
  )
}

export interface SerieLeadRow { dia: string; leads: number; conversas: number }

/**
 * Quantas pessoas procuraram a rede em cada dia.
 *
 * Existe para dar DENOMINADOR ao faturamento: sem isto o painel mostra que
 * caiu, mas nao se caiu por entrar menos gente ou por converter pior — que e
 * a pergunta que a diretoria faz primeiro.
 *
 * O dia sai de `created_at`, a abertura da conversa, enquanto a venda sai da
 * data em que foi fechada. Sao datas diferentes de proposito: o lead pertence
 * ao dia em que chegou. Cruzar as duas da a taxa DO PERIODO (vendas do mes
 * sobre leads do mes), nao a do grupo (quanto daquele lote especifico de
 * leads acabou comprando) — no mes a diferenca e pequena, no dia e grande,
 * porque quem chega hoje costuma fechar semanas depois.
 */
export function leadsPorDia(f: Filters): SerieLeadRow[] {
  const w = janelaLead(f)
  return all<SerieLeadRow>(
    `SELECT date(c.created_at, 'unixepoch', '${TZ}') AS dia,
            COUNT(DISTINCT c.contact_id) AS leads,
            COUNT(DISTINCT c.id)         AS conversas
     ${BASE} WHERE ${w.sql} AND ${LEAD}
      GROUP BY dia ORDER BY dia`,
    w.params,
  )
}

export interface LeadMesRow { mes: string; leads: number; conversas: number }

/**
 * Leads por mes.
 *
 * Precisa de consulta propria em vez de somar a serie diaria: quem escreve na
 * segunda e de novo na quarta e uma pessoa so no mes, mas duas na soma dos
 * dias. Com ~1,4 conversa por contato, somar os dias inflaria o denominador e
 * faria a conversao parecer pior do que e.
 */
export function leadsPorMes(f: Filters): LeadMesRow[] {
  const w = janelaLead(f)
  return all<LeadMesRow>(
    `SELECT strftime('%Y-%m', c.created_at, 'unixepoch', '${TZ}') AS mes,
            COUNT(DISTINCT c.contact_id) AS leads,
            COUNT(DISTINCT c.id)         AS conversas
     ${BASE} WHERE ${w.sql} AND ${LEAD}
      GROUP BY mes ORDER BY mes`,
    w.params,
  )
}

/**
 * Pessoas distintas no periodo inteiro.
 *
 * Mesmo motivo do mensal, um nivel acima: nao da para somar os meses.
 */
export function totalLeads(f: Filters): number {
  const w = janelaLead(f)
  const r = all<{ leads: number }>(
    `SELECT COUNT(DISTINCT c.contact_id) AS leads ${BASE} WHERE ${w.sql} AND ${LEAD}`,
    w.params,
  )[0]
  return r?.leads ?? 0
}

export interface MotivoRow { motivo: string; total: number }

export function motivosNaoVenda(f: Filters): MotivoRow[] {
  const w = janelaLead(f)
  return all<MotivoRow>(
    `SELECT c.reason AS motivo, COUNT(DISTINCT c.id) AS total
     ${BASE} WHERE ${w.sql} AND c.reason IS NOT NULL AND c.has_label_venda = 0
      GROUP BY c.reason ORDER BY total DESC LIMIT 12`,
    w.params,
  )
}

export interface VendaRow {
  id: number; contato: string | null; atendente: string | null; canal: string | null
  valor: number; reserva: string | null; quando: number; status: string | null
}

export function ultimasVendas(f: Filters, limit = 30): VendaRow[] {
  const w = janelaVenda(f)
  return all<VendaRow>(
    `SELECT v.conversation_id AS id,
            COALESCE(c.contact_name, v.cliente) AS contato,
            ${ATENDENTE} AS atendente,
            i.name AS canal,
            v.valor,
            v.reserva,
            v.quando,
            CASE WHEN v.fonte = 'chatwoot' THEN 'so no Chatwoot' ELSE c.status END AS status
     ${BASE_VENDA} WHERE ${w.sql}
      ORDER BY v.quando DESC, v.valor DESC LIMIT ${Number(limit)}`,
    w.params,
  )
}

export function listaAgentes() {
  return all<{ id: number; name: string }>('SELECT id, name FROM agents ORDER BY name', [])
}

export function listaCanais() {
  return all<{ id: number; name: string }>('SELECT id, name FROM inboxes ORDER BY name', [])
}

export function statusBanco() {
  const row = all<{ total: number; ultima: number | null; primeira: number | null }>(
    `SELECT COUNT(*) AS total, MAX(synced_at) AS ultima, MIN(created_at) AS primeira FROM conversations`, [],
  )[0]
  return row ?? { total: 0, ultima: null, primeira: null }
}

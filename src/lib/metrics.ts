import { db } from './db'
import { norm } from './parse'

/** Brasil nao tem mais horario de verao, entao o deslocamento e fixo. */
const TZ = process.env.TZ_OFFSET ?? '-3 hours'

/**
 * O que conta como venda no Chatwoot.
 *
 * `valor_faturado` sozinho NAO serve: ele e preenchido tambem em orcamento que
 * nao fechou (na conferencia, 741 conversas tinham valor sem estar na planilha
 * de vendas, contra 2 que estavam). O marcador real de venda fechada e o rotulo
 * `venda_lançada`; o valor entra como o quanto essa venda rendeu.
 */
const VENDA = 'c.has_label_venda = 1 AND c.value > 0'

/**
 * Nome do atendente.
 *
 * O `assignee` do Chatwoot fica vazio na maioria das conversas (72% do valor
 * vendido, na conferencia), mas a planilha sabe quem foi em ~81% desses casos.
 * Entao a planilha entra como segunda fonte de atribuicao, nunca sobrescrevendo
 * um responsavel que ja exista no Chatwoot.
 */
const ATENDENTE = 'COALESCE(a.name, c.assignee_name, s.atendente)'

/**
 * QUANDO a venda aconteceu.
 *
 * O Chatwoot nao tem campo de data de venda — so `last_activity_at`, que e a
 * ultima vez que alguem mexeu na conversa. Datar venda por isso joga negocio
 * antigo para dentro da janela recente sempre que o cliente volta a escrever:
 * na conferencia de 30 dias isso inflava o faturamento em R$ 1,1 milhao (60%),
 * e 1.683 vendas caiam em datas diferentes das duas fontes.
 *
 * A planilha tem a data certa. Usamos a dela quando a conversa esta la, e
 * caimos para a ultima atividade so no que ainda nao entrou na planilha — que
 * e justamente a venda recem-fechada, onde as duas datas coincidem.
 */
const DATA_VENDA = "COALESCE(CAST(strftime('%s', s.data_venda) AS INTEGER), c.last_activity_at)"

/**
 * Toda consulta parte daqui: conversa + agente + caixa + planilha.
 *
 * A planilha entra agregada de proposito. Uma conversa pode ter mais de uma
 * venda registrada (o cliente reservou duas vezes na mesma conversa), e um
 * JOIN direto duplicaria a linha da conversa — inflando o faturamento. A
 * subconsulta devolve no maximo uma linha por conversa: a maior venda dela.
 */
const BASE = `
  FROM conversations c
  LEFT JOIN agents a ON a.id = c.assignee_id
  LEFT JOIN inboxes i ON i.id = c.inbox_id
  LEFT JOIN (
    SELECT conversation_id, atendente, data_venda, MAX(valor) AS maior
      FROM sheet_sales
     WHERE conversation_id IS NOT NULL AND suspeita = 0
     GROUP BY conversation_id
  ) s ON s.conversation_id = c.id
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

/** Janela das VENDAS: pela data em que a venda aconteceu. */
function janelaVenda(f: Filters) {
  const r = recorte(f)
  return { sql: `${DATA_VENDA} BETWEEN ? AND ?${r.sql}`, params: [f.from, f.to, ...r.params] }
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
}

export function kpis(f: Filters): Kpis {
  const wv = janelaVenda(f)
  const v = all<{
    faturamento: number; vendas: number; reservas: number
    sem_atend_valor: number; sem_atend_vendas: number
  }>(
    `SELECT COALESCE(SUM(c.value), 0)                                          AS faturamento,
            COUNT(*)                                                           AS vendas,
            COUNT(DISTINCT CASE WHEN c.booking IS NOT NULL THEN c.booking END)  AS reservas,
            COALESCE(SUM(CASE WHEN ${ATENDENTE} IS NULL THEN c.value ELSE 0 END), 0) AS sem_atend_valor,
            SUM(CASE WHEN ${ATENDENTE} IS NULL THEN 1 ELSE 0 END)              AS sem_atend_vendas
     ${BASE} WHERE ${VENDA} AND ${wv.sql}`,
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
  const rows = all<{ nome: string | null; id: number | null; faturamento: number; vendas: number; so_planilha: number }>(
    `SELECT ${ATENDENTE} AS nome,
            MAX(c.assignee_id) AS id,
            COALESCE(SUM(c.value), 0) AS faturamento,
            COUNT(*) AS vendas,
            MIN(CASE WHEN c.assignee_id IS NULL THEN 1 ELSE 0 END) AS so_planilha
     ${BASE} WHERE ${VENDA} AND ${w.sql}
      GROUP BY ${ATENDENTE}
      ORDER BY faturamento DESC`,
    w.params,
  )
  const ativos = nomesAtivos()
  const total = rows.reduce((s, r) => s + r.faturamento, 0)
  return rows.map((r) => ({
    id: r.id,
    nome: r.nome ?? 'Sem atendente',
    daPlanilha: r.nome ? r.so_planilha === 1 : false,
    saiu: saiu(r.nome ?? '', ativos),
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.vendas,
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
  const rows = all<{ id: number | null; nome: string | null; faturamento: number; vendas: number }>(
    `SELECT c.inbox_id AS id,
            i.name AS nome,
            COALESCE(SUM(c.value), 0) AS faturamento,
            COUNT(*) AS vendas
     ${BASE} WHERE ${VENDA} AND ${w.sql}
      GROUP BY c.inbox_id
      ORDER BY faturamento DESC`,
    w.params,
  )
  return rows.map((r) => ({
    id: r.id,
    nome: r.nome ?? `Canal ${r.id ?? '?'}`,
    faturamento: r.faturamento,
    vendas: r.vendas,
    conversas: r.vendas,
    ticketMedio: r.vendas ? r.faturamento / r.vendas : 0,
  }))
}

export interface SerieRow { dia: string; faturamento: number; vendas: number; conversas: number }

export function serieDiaria(f: Filters): SerieRow[] {
  const w = janelaVenda(f)
  return all<SerieRow>(
    `SELECT date(${DATA_VENDA}, 'unixepoch', '${TZ}') AS dia,
            COALESCE(SUM(c.value), 0) AS faturamento,
            COUNT(*) AS vendas,
            COUNT(DISTINCT c.id) AS conversas
     ${BASE} WHERE ${VENDA} AND ${w.sql}
      GROUP BY dia ORDER BY dia`,
    w.params,
  )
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
    `SELECT c.id,
            c.contact_name AS contato,
            ${ATENDENTE} AS atendente,
            i.name AS canal,
            c.value AS valor,
            c.booking AS reserva,
            ${DATA_VENDA} AS quando,
            c.status
     ${BASE} WHERE ${VENDA} AND ${w.sql}
      ORDER BY quando DESC, c.value DESC LIMIT ${Number(limit)}`,
    w.params,
  )
}

export function listaAgentes() {
  return all<{ id: number; name: string }>('SELECT id, name FROM agents ORDER BY name', [])
}

export function listaCanais() {
  return all<{ id: number; name: string }>('SELECT id, name FROM inboxes ORDER BY name', [])
}

/** Compara nomes ignorando acento, caixa e espaco sobrando. */
function chaveNome(s: string): string {
  return norm(s).replace(/\s+/g, ' ')
}

/**
 * Quem ainda e usuario do Chatwoot hoje.
 *
 * Gente que saiu da empresa continua no historico de vendas — e deve mesmo
 * continuar —, mas comparar quem vendeu mais sem saber quem ainda esta na casa
 * leva a conclusao errada. O painel marca os que sairam em vez de esconde-los.
 *
 * Enquanto a tabela de agentes estiver vazia (sem token do Chatwoot), ninguem e
 * marcado como ex-atendente: sem a lista, a ausencia nao prova nada.
 */
export function nomesAtivos(): Set<string> | null {
  const rows = all<{ name: string | null }>('SELECT name FROM agents', [])
  if (!rows.length) return null
  return new Set(rows.map((r) => chaveNome(r.name ?? '')).filter(Boolean))
}

/** true quando o nome nao consta mais na lista de atendentes do Chatwoot. */
export function saiu(nome: string, ativos: Set<string> | null): boolean {
  if (!ativos || !nome || nome === 'Sem atendente') return false
  return !ativos.has(chaveNome(nome))
}

export function statusBanco() {
  const row = all<{ total: number; ultima: number | null; primeira: number | null }>(
    `SELECT COUNT(*) AS total, MAX(synced_at) AS ultima, MIN(created_at) AS primeira FROM conversations`, [],
  )[0]
  return row ?? { total: 0, ultima: null, primeira: null }
}

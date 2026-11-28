import { readFileSync } from 'node:fs'
import { env } from './env'
import { norm } from './parse'
import { logSync, setMeta, substituirVendasPlanilha, type SheetSaleRow } from './db'

/**
 * Importador da planilha de vendas do Google Sheets.
 *
 * A planilha tem uma aba consolidada mais uma aba por mes de venda, entao a
 * mesma venda aparece em varias abas. Somar as abas cruas triplica o
 * faturamento — por isso tudo passa por deduplicacao antes de virar numero.
 */

export interface LinhaPlanilha {
  id: string
  conversationId: number | null
  dataInicio: string | null
  dataVenda: string | null
  cliente: string | null
  whatsapp: string | null
  atendente: string | null
  equipe: string | null
  labels: string[]
  valor: number
  reserva: string | null
  url: string | null
  aba: string
}

export interface ResultadoImport {
  abas: number
  linhasLidas: number
  totalizadoresDescartados: number
  vendas: number
  suspeitas: number
  faturamento: number
}

export interface Apelidos {
  /** chave normalizada -> nome canonico */
  atendentes: Record<string, string>
  equipes: Record<string, string>
}

const SEM_APELIDOS: Apelidos = { atendentes: {}, equipes: {} }

/**
 * Le <CONFIG_DIR>/apelidos.json, que unifica grafias diferentes da mesma pessoa
 * ("Joyce" e "Joice") sem precisar mexer na planilha.
 */
export function lerApelidos(): Apelidos {
  try {
    const bruto = JSON.parse(readFileSync(`${env.configDir}/apelidos.json`, 'utf8')) as Partial<Apelidos>
    const map = (o: Record<string, string> | undefined) =>
      Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [norm(k), v]))
    return { atendentes: map(bruto.atendentes), equipes: map(bruto.equipes) }
  } catch {
    return SEM_APELIDOS
  }
}

/** Parser de CSV que respeita aspas, virgulas e quebras de linha dentro do campo. */
export function parseCSV(texto: string): string[][] {
  const linhas: string[][] = []
  let campo = ''
  let linha: string[] = []
  let aspas = false

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++ } else aspas = false
      } else campo += c
    } else if (c === '"') aspas = true
    else if (c === ',') { linha.push(campo); campo = '' }
    else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = '' }
    else if (c !== '\r') campo += c
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha) }
  return linhas
}

/** dd/mm/aa, dd/mm/aaaa e d/m/aaaa -> aaaa-mm-dd */
export function dataISO(s: string): string | null {
  const m = String(s ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/)
  if (!m) return null
  const [, d, mes, ano] = m
  const a = ano.length === 2 ? `20${ano}` : ano
  const iso = `${a}-${mes.padStart(2, '0')}-${d.padStart(2, '0')}`
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

function dinheiro(s: string): number {
  const n = Number(String(s ?? '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])

/**
 * A planilha grava a mesma equipe com capitalizacoes diferentes
 * ("Campo Dos Sonhos" e "campo dos sonhos"), o que partiria o grafico em dois.
 * Normalizamos para uma forma canonica antes de agrupar.
 */
function tituloPt(s: string): string {
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((p, i) => (i > 0 && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ')
}

/**
 * A coluna Equipe as vezes traz o objeto cru do Chatwoot em vez do nome.
 * Aceita ambos e devolve o nome bruto (a grafia canonica sai no pos-passo).
 */
function limpaEquipe(s: string): string | null {
  let t = String(s ?? '').trim()
  if (!t) return null
  if (t.startsWith('{')) {
    try {
      const o = JSON.parse(t) as { name?: string }
      if (o?.name) t = String(o.name).trim()
    } catch {
      const m = t.match(/"name"\s*:\s*"([^"]+)"/)
      if (m) t = m[1].trim()
    }
  }
  if (norm(t) === 'nenhuma equipe selecionada') return null
  return t.replace(/\s+/g, ' ')
}

function limpaAtendente(s: string): string | null {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  if (/n[ãa]o atribu/i.test(t)) return null
  return t
}

/**
 * Escolhe uma grafia unica para cada nome escrito de varias formas.
 * Marca registrada com maiuscula no meio ("RelayOn") vence, porque e a grafia
 * que alguem digitou de proposito; senao cai no Title Case em portugues.
 */
function canonicalizar(valores: (string | null)[], apelidos: Record<string, string>): Map<string, string> {
  const variantes = new Map<string, Map<string, number>>()
  for (const v of valores) {
    if (!v) continue
    const chave = norm(v)
    const m = variantes.get(chave) ?? new Map<string, number>()
    m.set(v, (m.get(v) ?? 0) + 1)
    variantes.set(chave, m)
  }

  const saida = new Map<string, string>()
  for (const [chave, m] of variantes) {
    if (apelidos[chave]) { saida.set(chave, apelidos[chave]); continue }
    const camel = [...m.entries()]
      .filter(([v]) => v.split(/\s+/).some((p) => /[a-záéíóúâêôãõç].*[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(p)))
      .sort((a, b) => b[1] - a[1])[0]
    saida.set(chave, camel ? camel[0] : tituloPt([...m.keys()][0]))
  }
  return saida
}

/** Descobre os gids das abas a partir da pagina publica da planilha. */
export async function descobrirAbas(sheetId: string): Promise<string[]> {
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Nao consegui abrir a planilha (${res.status}). Ela esta compartilhada como "qualquer pessoa com o link"?`)
  const html = await res.text()
  const gids = new Set<string>()
  for (const m of html.matchAll(/gid=(\d+)/g)) gids.add(m[1])
  if (!gids.size) gids.add('0')
  return [...gids]
}

async function baixarAba(sheetId: string, gid: string): Promise<string[][]> {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) return []
  return parseCSV(await res.text()).filter((r) => r.some((c) => c.trim()))
}

/**
 * Le todas as abas de venda e devolve as linhas ja normalizadas.
 * Abas com outro cabecalho (taxonomia de rotulos, por exemplo) sao ignoradas.
 */
export async function lerPlanilha(sheetId = env.sheetId): Promise<{ linhas: LinhaPlanilha[]; abas: number }> {
  if (!sheetId) throw new Error('SHEET_ID nao configurado')
  const gids = await descobrirAbas(sheetId)
  const apelidos = lerApelidos()
  const linhas: LinhaPlanilha[] = []
  let abasDeVenda = 0

  for (const gid of gids) {
    const grade = await baixarAba(sheetId, gid)
    if (!grade.length) continue
    const cab = grade[0].map((c) => c.trim())
    if (!cab.includes('DataInicio') || !cab.includes('Valor')) continue
    abasDeVenda++

    const ix = Object.fromEntries(cab.map((c, i) => [c, i])) as Record<string, number>
    // A coluna do telefone se chama WhatsApp em umas abas e ID em outras.
    const colTel = ix.WhatsApp ?? ix.ID

    for (const r of grade.slice(1)) {
      const url = (r[ix.URL_Conversa] ?? '').trim()
      const m = url.match(/conversations\/(\d+)/)
      const valor = dinheiro(r[ix.Valor] ?? '')
      const dataVenda = dataISO(r[ix.DataVenda] ?? '')

      linhas.push({
        id: `${m ? m[1] : 'x'}|${dataVenda ?? ''}|${valor}`,
        conversationId: m ? Number(m[1]) : null,
        dataInicio: dataISO(r[ix.DataInicio] ?? ''),
        dataVenda,
        cliente: (r[ix.Cliente] ?? '').trim() || null,
        whatsapp: colTel !== undefined ? ((r[colTel] ?? '').trim() || null) : null,
        atendente: limpaAtendente(r[ix.Atendente] ?? ''),
        equipe: limpaEquipe(r[ix.Equipe] ?? ''),
        labels: (r[ix.Pacote] ?? '').split(',').map((s) => s.trim()).filter(Boolean),
        valor,
        reserva: ix.Reserva !== undefined ? ((r[ix.Reserva] ?? '').trim() || null) : null,
        url: url || null,
        aba: gid,
      })
    }
  }

  // Pos-passo: uma grafia so por nome, agora que vimos todas as abas.
  const nomes = canonicalizar(linhas.map((l) => l.atendente), apelidos.atendentes)
  const equipes = canonicalizar(linhas.map((l) => l.equipe), apelidos.equipes)
  for (const l of linhas) {
    if (l.atendente) l.atendente = nomes.get(norm(l.atendente)) ?? l.atendente
    if (l.equipe) l.equipe = equipes.get(norm(l.equipe)) ?? l.equipe
  }

  return { linhas, abas: abasDeVenda }
}

/**
 * Colapsa as repeticoes ENTRE abas — e so entre abas.
 *
 * Identidade da venda = (conversa, data da venda, valor). A mesma venda esta
 * escrita na aba consolidada e na aba do mes, e isso e uma venda so.
 *
 * Duas linhas iguais DENTRO da mesma aba podem ser duas vendas de verdade (a
 * familia fecha dois chales iguais no mesmo atendimento) ou a mesma linha
 * colada duas vezes. Quem desempata e a outra aba, porque a venda esta escrita
 * na consolidada E na aba do mes: se as duas repetem, repetiu de verdade; se
 * so uma repete, foi erro de digitacao naquela aba. Por isso a quantidade
 * final e o MENOR numero de ocorrencias entre as abas — nunca a soma (que
 * duplicaria), nunca 1 (que perderia a venda gemea legitima).
 *
 * Sem esse desempate seriam +255 vendas e +R$ 1.056.589, quase tudo numa aba
 * so (nov/dez-2025, 253 das 255). Com ele, +5 vendas e +R$ 25.770.
 *
 * Linhas sem URL de conversa sao os totalizadores de rodape da planilha, nao
 * vendas: entram somente na contagem de descarte.
 */
export function deduplicar(linhas: LinhaPlanilha[]) {
  const totalizadores = linhas.filter((l) => !l.conversationId)

  const porAba = new Map<string, Map<string, LinhaPlanilha[]>>()
  for (const l of linhas) {
    if (!l.conversationId) continue
    let m = porAba.get(l.aba)
    if (!m) { m = new Map(); porAba.set(l.aba, m) }
    const arr = m.get(l.id)
    if (arr) arr.push(l)
    else m.set(l.id, [l])
  }

  // Quantidade = o que as abas CONCORDAM, ou seja o minimo entre elas.
  //
  // Duas linhas iguais na mesma aba podem ser duas vendas de verdade (dois
  // chales iguais no mesmo atendimento) ou linha colada duas vezes. Quem
  // desempata e a outra aba: a venda esta escrita na consolidada E na aba do
  // mes, entao se as duas repetem, repetiu de verdade; se so uma repete,
  // aquela aba errou. A aba de nov/dez-2025 tem 253 linhas repetidas que a
  // consolidada nao tem — pelo minimo elas caem, como devem.
  const quantidade = new Map<string, number>()
  for (const m of porAba.values()) {
    for (const [id, arr] of m) {
      const atual = quantidade.get(id)
      quantidade.set(id, atual === undefined ? arr.length : Math.min(atual, arr.length))
    }
  }

  // Campo vazio numa aba costuma estar preenchido na outra: junta o melhor de
  // todas antes de materializar as copias.
  const completo = new Map<string, LinhaPlanilha>()
  for (const l of linhas) {
    if (!l.conversationId) continue
    const a = completo.get(l.id)
    if (!a) { completo.set(l.id, l); continue }
    completo.set(l.id, {
      ...a,
      cliente: a.cliente ?? l.cliente,
      atendente: a.atendente ?? l.atendente,
      equipe: a.equipe ?? l.equipe,
      reserva: a.reserva ?? l.reserva,
      url: a.url ?? l.url,
    })
  }

  const vendas: LinhaPlanilha[] = []
  for (const [id, n] of quantidade) {
    const base = completo.get(id)!
    // O id e chave primaria no banco, entao a 2a copia precisa de id proprio.
    for (let i = 0; i < n; i++) vendas.push(i === 0 ? base : { ...base, id: `${id}#${i + 1}` })
  }

  return { vendas, totalizadoresDescartados: totalizadores.length }
}

/** Acima deste valor a linha vira "a revisar" e sai dos totais. */
export function ehSuspeita(l: LinhaPlanilha): boolean {
  return l.valor >= env.limiteSuspeito || l.valor <= 0
}

/** Le a planilha inteira, deduplica e substitui o conteudo da tabela local. */
export async function importarPlanilha(sheetId = env.sheetId): Promise<ResultadoImport> {
  const inicio = Math.floor(Date.now() / 1000)
  try {
    const { linhas, abas } = await lerPlanilha(sheetId)
    const { vendas, totalizadoresDescartados } = deduplicar(linhas)

    const rows: SheetSaleRow[] = vendas.map((v) => ({
      id: v.id,
      conversation_id: v.conversationId,
      data_inicio: v.dataInicio,
      data_venda: v.dataVenda,
      cliente: v.cliente,
      whatsapp: v.whatsapp,
      atendente: v.atendente,
      equipe: v.equipe,
      labels: JSON.stringify(v.labels),
      valor: v.valor,
      reserva: v.reserva,
      url: v.url,
      suspeita: ehSuspeita(v) ? 1 : 0,
    }))

    substituirVendasPlanilha(rows)
    setMeta('last_sheet_import_at', String(inicio))
    logSync('planilha', inicio, rows.length)

    const validas = rows.filter((r) => !r.suspeita)
    return {
      abas,
      linhasLidas: linhas.length,
      totalizadoresDescartados,
      vendas: validas.length,
      suspeitas: rows.length - validas.length,
      faturamento: validas.reduce((s, r) => s + r.valor, 0),
    }
  } catch (e) {
    logSync('planilha', inicio, 0, e instanceof Error ? e.message : String(e))
    throw e
  }
}

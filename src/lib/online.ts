import { env } from './env'
import { norm, tituloPt, toMoney } from './parse'
import { descobrirAbas, parseCSV } from './sheet'
import { logSync, setMeta, substituirVendasOnline, type VendaOnlineRow } from './db'

/**
 * Importador da venda online (Omnibees), o motor de reserva do site.
 *
 * A planilha tem tres abas com o MESMO formato de matriz:
 *
 *   Chatwoot (cabecalho "Follow")  -> o atendimento humano
 *   Omnibees                       -> a venda online
 *   Total  ("Follow/Niara e Omnibees") -> a soma das duas
 *
 * So a aba Omnibees entra aqui. A aba "Chatwoot" e a mesma coisa que o painel
 * ja le da planilha de vendas linha a linha — conferido: ago, set e out de
 * 2026 batem ao centavo com o que o painel mostra hoje. E a aba "Total" e a
 * soma: importar ela tambem dobraria o faturamento.
 *
 * O bloco "Faturamento NIARA" que aparece na aba do Follow tambem nao soma:
 * e o mesmo numero do Follow daquele periodo, so que aberto por hotel.
 *
 * GRAO: mes e hotel. Nao existe linha de venda, nem atendente, nem contagem
 * de reservas. Tudo que o painel mostra desta fonte respeita esse limite.
 */

export interface LinhaOnline {
  mes: string
  hotel: string
  valor: number
}

export interface ResultadoImportOnline {
  aba: string
  meses: number
  hoteis: number
  linhas: number
  faturamento: number
  primeiro: string | null
  ultimo: string | null
}

const MES_POR_NOME: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
}

/**
 * Nome do hotel, ou null quando a linha nao e de hotel.
 *
 * Descarta o totalizador e o cabecalho porque eles moram na mesma coluna dos
 * hoteis: somar "Total da rede" junto dobraria o faturamento do mes.
 */
function hotelDaLinha(bruto: string): string | null {
  const t = String(bruto ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  const n = norm(t)
  if (n.startsWith('total') || n.startsWith('faturamento')) return null
  return tituloPt(t)
}

/**
 * Valor da celula, ou null quando a celula nao tem numero.
 *
 * O "-" da planilha quer dizer "o hotel nem existia nesse mes", e isso nao e
 * zero: sem a distincao, a media mensal seria dividida por meses que nunca
 * tiveram operacao. "R$ 0,00" escrito de verdade continua valendo zero.
 */
function valorDaCelula(bruto: string): number | null {
  const t = String(bruto ?? '').trim()
  if (!t || !/\d/.test(t)) return null
  return toMoney(t)
}

/**
 * Le a matriz da aba e devolve uma linha por (mes, hotel).
 *
 * O arquivo e uma sequencia de blocos anuais. A linha "Faturamento 2026" abre
 * o bloco e ela mesma carrega os nomes dos meses nas colunas seguintes; as
 * linhas abaixo sao os hoteis. O mes sai do NOME escrito no cabecalho, nao da
 * posicao da coluna, para uma coluna a mais no meio nao deslocar o ano todo.
 */
export function lerMatriz(grade: string[][]): LinhaOnline[] {
  const linhas: LinhaOnline[] = []
  let ano: string | null = null
  let colunas: { col: number; mes: number }[] = []

  for (const linha of grade) {
    const primeira = String(linha[0] ?? '').trim()
    const n = norm(primeira)

    if (n.startsWith('faturamento')) {
      const m = n.match(/^faturamento\s+(\d{4})$/)
      // Bloco sem ano no titulo ("Faturamento NIARA") nao e serie mensal
      // desta fonte: zera o estado para as linhas dele nao caírem no ano
      // anterior, que era o bug obvio de um parser posicional.
      ano = m ? m[1] : null
      colunas = []
      if (ano) {
        linha.forEach((celula, col) => {
          if (col === 0) return
          const mes = MES_POR_NOME[norm(celula)]
          if (mes) colunas.push({ col, mes })
        })
      }
      continue
    }

    if (!ano || !colunas.length) continue
    const hotel = hotelDaLinha(primeira)
    if (!hotel) continue

    for (const { col, mes } of colunas) {
      const valor = valorDaCelula(linha[col] ?? '')
      if (valor === null) continue
      linhas.push({ mes: `${ano}-${String(mes).padStart(2, '0')}`, hotel, valor })
    }
  }

  return linhas
}

/**
 * Acha a aba da venda online e devolve a grade dela.
 *
 * A aba e reconhecida pelo texto da PRIMEIRA CELULA, por igualdade exata.
 * Parear nome e gid pelo HTML do Google seria uma requisicao em vez de tres,
 * mas se o Google mudar essa marcacao o pareamento quebra calado e a gente
 * importa a aba errada — e a aba errada aqui e a "Total", que dobraria o
 * faturamento. Conferir a celula e auto-verificavel: so aceita a aba que diz
 * ser a certa. E a igualdade tem de ser exata justamente por causa dela:
 * "Follow/Niara e Omnibees" CONTEM "Omnibees".
 */
export async function acharAba(sheetId: string): Promise<{ gid: string; grade: string[][] }> {
  const alvo = norm(env.sheetOnlineAba)
  const vistas: string[] = []

  for (const gid of await descobrirAbas(sheetId)) {
    const res = await fetch(
      `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`,
      { cache: 'no-store' },
    )
    if (!res.ok) continue
    const grade = parseCSV(await res.text()).filter((r) => r.some((c) => c.trim()))
    if (!grade.length) continue
    const rotulo = String(grade[0][0] ?? '').trim()
    vistas.push(rotulo || `(gid ${gid} sem titulo)`)
    if (norm(rotulo) === alvo) return { gid, grade }
  }

  throw new Error(
    `Nao achei a aba "${env.sheetOnlineAba}" na planilha da venda online. ` +
    `A primeira celula de cada aba diz: ${vistas.join(' | ') || 'nenhuma aba legivel'}.`,
  )
}

/** Le a aba da venda online e substitui o conteudo da tabela local. */
export async function importarVendaOnline(sheetId = env.sheetOnlineId): Promise<ResultadoImportOnline> {
  const inicio = Math.floor(Date.now() / 1000)
  if (!sheetId) throw new Error('SHEET_ONLINE_ID nao configurado')

  try {
    const { gid, grade } = await acharAba(sheetId)
    const linhas = lerMatriz(grade)
    if (!linhas.length) {
      throw new Error(`A aba "${env.sheetOnlineAba}" (gid ${gid}) nao rendeu nenhum mes. O formato mudou?`)
    }

    // Mesmo par (mes, hotel) duas vezes seria chave duplicada no banco. Nao
    // acontece no formato atual, mas a planilha e editada a mao: somar e mais
    // seguro que estourar o import inteiro.
    const acc = new Map<string, VendaOnlineRow>()
    for (const l of linhas) {
      const chave = `${l.mes}|${l.hotel}`
      const a = acc.get(chave)
      if (a) a.valor += l.valor
      else acc.set(chave, { mes: l.mes, hotel: l.hotel, valor: l.valor })
    }
    const rows = [...acc.values()]

    substituirVendasOnline(rows)
    setMeta('last_online_import_at', String(inicio))
    logSync('venda-online', inicio, rows.length)

    const meses = [...new Set(rows.map((r) => r.mes))].sort()
    return {
      aba: gid,
      meses: meses.length,
      hoteis: new Set(rows.map((r) => r.hotel)).size,
      linhas: rows.length,
      faturamento: rows.reduce((s, r) => s + r.valor, 0),
      primeiro: meses[0] ?? null,
      ultimo: meses[meses.length - 1] ?? null,
    }
  } catch (e) {
    logSync('venda-online', inicio, 0, e instanceof Error ? e.message : String(e))
    throw e
  }
}

import { db } from './db'
import { norm } from './parse'
import { lerApelidos } from './sheet'

/**
 * Identidade do atendente: uma pessoa, um nome.
 *
 * O PROBLEMA
 * A planilha passou a gravar o nome completo em umas linhas e so o primeiro
 * nome em outras ("Nicael" numa, "Nicael Ometto" na seguinte), enquanto o
 * Chatwoot guarda a propria grafia cadastrada. Comparando texto com texto, a
 * mesma pessoa virava duas linhas no ranking e, pior, a variante que nao batia
 * com nenhum usuario do Chatwoot era marcada como "(saiu)" — oito pessoas
 * apareciam como ex-funcionarias sem ter saido.
 *
 * A SOLUCAO
 * Esta tabela traduz toda grafia conhecida para um nome canonico. Como ela e
 * montada em JavaScript (onde da para tirar acento) mas consultada em SQL, a
 * chave e o texto CRU, exatamente como esta na coluna de origem — inclusive
 * com o espaco sobrando de "Anna ". Assim o JOIN e igualdade simples, sem
 * depender do lower() do SQLite, que nao mexe em caractere acentuado.
 *
 * A REGRA DE FUSAO (conservadora de proposito)
 * Agrupa por primeiro nome e, dentro do balde, funde duas grafias quando uma e
 * PREFIXO da outra, token a token: "Nicael" com "Nicael Ometto", "Ana Paula"
 * com "Ana Paula Lopes". A fusao e transitiva, entao "Anna", "Anna Zulian" e
 * "Anna Carolina" caem juntas pela ponte do "Anna".
 *
 * Dois nomes completos que so dividem o comeco nunca se fundem — e por isso
 * "Treinamento Campo dos Sonhos" e "Treinamento Central de Reservas" continuam
 * separados, como devem.
 *
 * E a travessa: se DOIS usuarios do Chatwoot dividem o primeiro nome ("Sérgio"
 * e "Sergio Franco" sao duas pessoas cadastradas), o balde inteiro fica
 * intocado. Sem saber de quem e a venda, fundir seria inventar numero.
 *
 * Para o que a regra nao alcanca existe o apelidos.json: um nome apontado ali e
 * levado para o grupo do canonico indicado, e isso vence a regra automatica —
 * serve tanto para juntar quanto para separar.
 */

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])

function tituloPt(s: string): string {
  return s.trim().toLowerCase().split(/\s+/)
    .map((p, i) => (i > 0 && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ')
}

/**
 * Arruma a caixa do nome. A planilha e o Chatwoot trazem de tudo — "MARIA",
 * "joice", "Luana kethyllin biasseto de moraes gianecchini" —, entao o padrao e
 * Title Case em portugues. Grafia com maiuscula no meio da palavra ("RelayOn",
 * "McDonald") passa intacta: foi digitada assim de proposito.
 */
function exibir(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim()
  if (!t) return t
  const camel = t.split(' ').some((p) => /[a-záéíóúâêôãõç].*[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/.test(p))
  return camel ? t : tituloPt(t)
}

export interface Variante {
  /** Texto cru, como aparece no banco. Vira a chave do JOIN. */
  raw: string
  /** Sem acento, minusculo, espaco unico. */
  chave: string
  tokens: string[]
  /** Quanto essa grafia aparece — decide qual nome representa o grupo. */
  peso: number
  /** Esta grafia e de um usuario cadastrado no Chatwoot? */
  doChatwoot: boolean
}

export interface Identidade {
  nome: string
  saiu: boolean
  /** Todas as grafias que caem nesta identidade. */
  grafias: string[]
}

function coletar(): Variante[] {
  const d = db()
  const mapa = new Map<string, Variante>()

  const juntar = (raw: string | null, peso: number, doChatwoot: boolean) => {
    if (!raw) return
    const chave = norm(raw).replace(/\s+/g, ' ')
    if (!chave) return
    const v = mapa.get(raw)
    if (v) {
      v.peso += peso
      v.doChatwoot = v.doChatwoot || doChatwoot
      return
    }
    mapa.set(raw, { raw, chave, tokens: chave.split(' '), peso, doChatwoot })
  }

  for (const r of d.prepare('SELECT name FROM agents').all() as { name: string | null }[]) {
    juntar(r.name, 1, true)
  }
  for (const r of d.prepare(
    `SELECT atendente AS nome, COUNT(*) AS n FROM sheet_sales
      WHERE atendente IS NOT NULL AND suspeita = 0 GROUP BY atendente`,
  ).all() as { nome: string; n: number }[]) {
    juntar(r.nome, r.n, false)
  }
  for (const r of d.prepare(
    `SELECT assignee_name AS nome, COUNT(*) AS n FROM conversations
      WHERE assignee_name IS NOT NULL GROUP BY assignee_name`,
  ).all() as { nome: string; n: number }[]) {
    juntar(r.nome, r.n, false)
  }

  return [...mapa.values()]
}

/** Qual variante da nome ao grupo: a mais completa, depois a mais usada. */
function representante(grupo: Variante[]): string {
  const melhor = [...grupo].sort((a, b) =>
    b.tokens.length - a.tokens.length ||
    b.peso - a.peso ||
    b.chave.length - a.chave.length ||
    a.chave.localeCompare(b.chave),
  )[0]
  return exibir(melhor.raw)
}

export function agruparIdentidades(variantes: Variante[], apelidos: Record<string, string>): Identidade[] {
  // 1. Apelido manda: o nome vai para o grupo do canonico indicado e sai da
  //    regra automatica. E assim que se separa um grupo fundido por engano.
  const forcado = new Map<string, string>()
  for (const v of variantes) {
    const alvo = apelidos[v.chave]
    if (alvo) forcado.set(v.raw, norm(alvo).replace(/\s+/g, ' '))
  }

  // 2. Baldes por primeiro nome, so com quem nao tem apelido.
  const baldes = new Map<string, Variante[]>()
  for (const v of variantes) {
    if (forcado.has(v.raw)) continue
    const p = v.tokens[0]
    if (!baldes.has(p)) baldes.set(p, [])
    baldes.get(p)!.push(v)
  }

  const grupos: Variante[][] = []

  for (const membros of baldes.values()) {
    // Dois cadastros do Chatwoot com o mesmo primeiro nome: nao se toca.
    const cadastrosDistintos = new Set(membros.filter((m) => m.doChatwoot).map((m) => m.chave))

    // Comeca cada grafia normalizada no seu proprio grupo...
    const dono = new Map<string, string>()
    const achar = (c: string): string => {
      let r = c
      while (dono.get(r) !== r) r = dono.get(r)!
      return r
    }
    const chaves = [...new Set(membros.map((m) => m.chave))]
    for (const c of chaves) dono.set(c, c)

    // ...e une quando uma e prefixo da outra, token a token.
    if (cadastrosDistintos.size < 2) {
      const tokens = new Map(chaves.map((c) => [c, c.split(' ')]))
      for (const a of chaves) {
        for (const b of chaves) {
          if (a === b) continue
          const ta = tokens.get(a)!, tb = tokens.get(b)!
          if (ta.length >= tb.length) continue
          if (ta.every((t, i) => t === tb[i])) dono.set(achar(b), achar(a))
        }
      }
    }

    const porRaiz = new Map<string, Variante[]>()
    for (const m of membros) {
      const raiz = achar(m.chave)
      if (!porRaiz.has(raiz)) porRaiz.set(raiz, [])
      porRaiz.get(raiz)!.push(m)
    }
    grupos.push(...porRaiz.values())
  }

  // 3. Os apontados por apelido, reunidos pelo canonico — e anexados ao grupo
  //    que ja contem esse canonico, se houver.
  const porCanonico = new Map<string, Variante[]>()
  for (const v of variantes) {
    const alvo = forcado.get(v.raw)
    if (!alvo) continue
    if (!porCanonico.has(alvo)) porCanonico.set(alvo, [])
    porCanonico.get(alvo)!.push(v)
  }
  for (const [canonico, membros] of porCanonico) {
    const destino = grupos.find((g) => g.some((m) => m.chave === canonico))
    if (destino) destino.push(...membros)
    else grupos.push(membros)
  }

  const temCadastro = variantes.some((v) => v.doChatwoot)
  return grupos.filter((g) => g.length).map((g) => ({
    nome: representante(g),
    // Sem a lista de usuarios do Chatwoot, a ausencia nao prova nada: ninguem
    // e marcado como ex-atendente.
    saiu: temCadastro ? !g.some((m) => m.doChatwoot) : false,
    grafias: g.map((m) => m.raw),
  }))
}

/** Recalcula a tabela de identidades a partir do que esta no banco hoje. */
export function reconstruirIdentidades(): { identidades: number; grafias: number; sairam: number; fundidas: number } {
  const variantes = coletar()
  const apelidos = lerApelidos().atendentes
  const ids = agruparIdentidades(variantes, apelidos)

  const d = db()
  const stmt = d.prepare('INSERT OR REPLACE INTO identidades(chave, nome, saiu) VALUES(?,?,?)')
  d.exec('BEGIN')
  try {
    d.exec('DELETE FROM identidades')
    for (const i of ids) for (const g of i.grafias) stmt.run(g, i.nome, i.saiu ? 1 : 0)
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  }

  return {
    identidades: ids.length,
    grafias: ids.reduce((s, i) => s + i.grafias.length, 0),
    sairam: ids.filter((i) => i.saiu).length,
    fundidas: ids.filter((i) => new Set(i.grafias.map((g) => norm(g))).size > 1).length,
  }
}

/** Nome canonico -> saiu da empresa. Usado para marcar as linhas do ranking. */
export function mapaSaiu(): Map<string, boolean> {
  const rows = db().prepare('SELECT nome, MAX(saiu) AS saiu FROM identidades GROUP BY nome')
    .all() as { nome: string; saiu: number }[]
  return new Map(rows.map((r) => [r.nome, r.saiu === 1]))
}

/** Para conferencia: quem foi fundido com quem. */
export function listaIdentidades(): Identidade[] {
  const rows = db().prepare('SELECT chave, nome, saiu FROM identidades ORDER BY nome, chave')
    .all() as { chave: string; nome: string; saiu: number }[]
  const m = new Map<string, Identidade>()
  for (const r of rows) {
    const i = m.get(r.nome) ?? { nome: r.nome, saiu: r.saiu === 1, grafias: [] }
    i.grafias.push(r.chave)
    m.set(r.nome, i)
  }
  return [...m.values()]
}

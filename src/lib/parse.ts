/** Remove acentos e normaliza para comparar chaves/rotulos vindos do Chatwoot. */
export function norm(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

/**
 * Le um atributo personalizado tolerando divergencia de chave.
 * Tenta a chave exata; depois uma chave normalizada equivalente;
 * por fim qualquer chave que contenha um dos termos indicados.
 */
export function pickAttr(
  attrs: Record<string, unknown> | null | undefined,
  key: string,
  contains: string[] = [],
): unknown {
  if (!attrs) return undefined
  if (key in attrs) return attrs[key]
  const target = norm(key)
  for (const k of Object.keys(attrs)) if (norm(k) === target) return attrs[k]
  for (const k of Object.keys(attrs)) {
    const nk = norm(k)
    if (contains.some((c) => nk.includes(norm(c)))) return attrs[k]
  }
  return undefined
}

/**
 * Converte o valor do atributo em numero. Aceita 3000, "3000",
 * "R$ 3.000,00", "3,000.00" e "1.500,50".
 */
export function toMoney(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0
  let s = String(raw).replace(/[^\d,.-]/g, '').trim()
  if (!s) return 0
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > lastDot) {
    // formato BR: 1.500,50
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (lastDot > lastComma) {
    // formato US: 1,500.50
    s = s.replace(/,/g, '')
  } else {
    s = s.replace(',', '.')
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : 0
}

export function toText(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  const s = String(raw).trim()
  return s === '' ? null : s
}

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])

/**
 * Grafia canonica de um nome proprio em portugues.
 *
 * As planilhas escrevem o mesmo nome de varios jeitos ("Campo Dos Sonhos",
 * "campo dos sonhos", " Colina dos sonhos") e cada grafia viraria uma barra
 * separada no grafico. Aqui vale como desempate unico: minuscula nas
 * preposicoes, maiuscula no resto.
 */
export function tituloPt(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((p, i) => (i > 0 && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ')
}

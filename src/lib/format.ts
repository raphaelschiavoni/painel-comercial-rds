const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const BRL2 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const NUM = new Intl.NumberFormat('pt-BR')
const PCT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 })
const UMA = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

export const brl = (n: number) => BRL.format(n || 0)
export const brl2 = (n: number) => BRL2.format(n || 0)
export const num = (n: number) => NUM.format(n || 0)
export const pct = (n: number) => PCT.format(n || 0)

/** Compacta para eixo: 1,2 mi / 340 mil / 900 */
export function compacto(n: number): string {
  const a = Math.abs(n)
  if (a >= 1_000_000) return `${UMA.format(n / 1_000_000)} mi`
  if (a >= 1_000) return `${UMA.format(n / 1_000)} mil`
  return NUM.format(n)
}

export function dataCurta(iso: string): string {
  const [a, m, d] = iso.split('-')
  return `${d}/${m}`
}

export function dataHora(unixSeconds: number): string {
  if (!unixSeconds) return '—'
  return new Date(unixSeconds * 1000).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

export function iniciais(nome: string): string {
  const p = nome.trim().split(/\s+/)
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?'
}

/** Aceita unix em segundos (Chatwoot) ou data ISO (planilha). */
export function quando(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '-'
  if (typeof v === 'number') return v ? dataHora(v) : '-'
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? dataHora(n) : String(v)
}

/** Hora do dia, para o carimbo de "atualizado as". */
export function hora(ms: number): string {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

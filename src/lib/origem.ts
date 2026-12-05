import type { NextRequest } from 'next/server'

/**
 * Recusa chamada vinda de outro site (CSRF) nas rotas que disparam trabalho
 * pesado. Navegador sempre manda `Origin` em POST; se veio, tem de ser o
 * proprio painel. Sem `Origin` (curl, script do administrador) passa: essas
 * chamadas nao carregam o cookie de ninguem por acidente.
 */
export function mesmaOrigem(req: NextRequest): boolean {
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return false
  const origem = req.headers.get('origin')
  if (!origem) return true
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim().toLowerCase()
  try {
    return host !== '' && new URL(origem).host.toLowerCase() === host
  } catch {
    return false
  }
}

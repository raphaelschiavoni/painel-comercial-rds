import '@/lib/boot'
import { NextRequest, NextResponse } from 'next/server'
import { env } from '@/lib/env'
import { publish } from '@/lib/bus'
import { syncIncremental } from '@/lib/sync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const RELEVANTES = new Set([
  'conversation_created',
  'conversation_updated',
  'conversation_status_changed',
  'conversation_resolved',
])

// O Chatwoot dispara varios eventos por interacao. Em vez de confiar no formato
// do payload do webhook (que difere do da API), usamos o evento so como gatilho
// e relemos a janela recente pela API — uma chamada, dado canonico.
const g = globalThis as unknown as { __cwbi_hook?: { last: number; timer: ReturnType<typeof setTimeout> | null } }
const est = (g.__cwbi_hook ??= { last: 0, timer: null })

function agendarSync() {
  const agora = Date.now()
  const espera = Math.max(0, 5000 - (agora - est.last))
  if (est.timer) return
  est.timer = setTimeout(async () => {
    est.timer = null
    est.last = Date.now()
    try {
      await syncIncremental(300)
      publish('webhook')
    } catch (e) {
      console.error('[chatwoot-bi] sync via webhook falhou:', e instanceof Error ? e.message : e)
    }
  }, espera)
}

export async function POST(req: NextRequest) {
  if (env.webhookSecret && req.nextUrl.searchParams.get('secret') !== env.webhookSecret) {
    return NextResponse.json({ erro: 'segredo invalido' }, { status: 401 })
  }

  let body: { event?: string } = {}
  try { body = await req.json() } catch { /* corpo vazio e aceitavel */ }

  if (body.event && RELEVANTES.has(body.event)) agendarSync()

  // Sempre 200: o Chatwoot desativa webhooks que falham repetidamente.
  return NextResponse.json({ ok: true })
}

export async function GET() {
  return NextResponse.json({ ok: true, dica: 'configure este endpoint como webhook no Chatwoot (metodo POST)' })
}

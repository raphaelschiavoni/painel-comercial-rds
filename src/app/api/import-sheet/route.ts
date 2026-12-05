import '@/lib/boot'
import { NextRequest, NextResponse } from 'next/server'
import { publish } from '@/lib/bus'
import { env } from '@/lib/env'
import { importarPlanilha } from '@/lib/sheet'
import { reconstruirIdentidades } from '@/lib/identidade'
import { statusPlanilha } from '@/lib/metrics-sheet'
import { mesmaOrigem } from '@/lib/origem'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  return NextResponse.json({ sheetId: env.sheetId || null, ...statusPlanilha() })
}

export async function POST(req: NextRequest) {
  if (!mesmaOrigem(req)) return NextResponse.json({ erro: 'origem recusada' }, { status: 403 })
  if (!env.sheetId) {
    return NextResponse.json({ erro: 'SHEET_ID nao configurado no .env' }, { status: 400 })
  }
  try {
    const r = await importarPlanilha()
    // A planilha traz grafias novas de nome a cada import; sem refazer as
    // identidades, a pessoa reaparece partida no ranking.
    const ident = reconstruirIdentidades()
    publish('planilha')
    return NextResponse.json({ ok: true, ...r, identidades: ident })
  } catch (e) {
    return NextResponse.json({ erro: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

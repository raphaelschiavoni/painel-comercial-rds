import '@/lib/boot'
import { NextRequest, NextResponse } from 'next/server'
import { publish } from '@/lib/bus'
import { backfillState, runBackfill, syncIncremental, syncReferenceData } from '@/lib/sync'
import { statusBanco } from '@/lib/metrics'
import { mesmaOrigem } from '@/lib/origem'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({ backfill: backfillState(), banco: statusBanco() })
}

export async function POST(req: NextRequest) {
  if (!mesmaOrigem(req)) return NextResponse.json({ erro: 'origem recusada' }, { status: 403 })
  const tipo = req.nextUrl.searchParams.get('tipo') ?? 'incremental'
  try {
    if (tipo === 'backfill') {
      void runBackfill(() => publish('backfill'))
      return NextResponse.json({ iniciado: true, backfill: backfillState() })
    }
    await syncReferenceData()
    const r = await syncIncremental()
    publish('sync')
    return NextResponse.json({ ok: true, ...r })
  } catch (e) {
    return NextResponse.json({ erro: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

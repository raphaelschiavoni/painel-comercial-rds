import '@/lib/boot'
import { NextRequest, NextResponse } from 'next/server'
import {
  kpis, listaAgentes, listaCanais, motivosNaoVenda, porAtendente, porCanal,
  serieDiaria, statusBanco, ultimasVendas, type Filters,
} from '@/lib/metrics'
import {
  aRevisar, kpisPlanilha, listaEquipes, perfisPlanilha, porAtendentePlanilha,
  porEquipePlanilha, porHotelPlanilha, serieDiariaPlanilha, statusPlanilha,
  ultimasVendasPlanilha,
} from '@/lib/metrics-sheet'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function nums(v: string | null): number[] {
  if (!v) return []
  return v.split(',').map(Number).filter((n) => Number.isFinite(n))
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const agora = Math.floor(Date.now() / 1000)
  const dias = Number(p.get('dias') ?? 30)
  const fonte = p.get('fonte') === 'chatwoot' ? 'chatwoot' : 'planilha'

  const f: Filters = {
    from: Number(p.get('de') ?? agora - dias * 86400),
    to: Number(p.get('ate') ?? agora),
    inboxIds: nums(p.get('canais')),
    agentIds: nums(p.get('atendentes')),
    dateField: p.get('campo') === 'created_at' ? 'created_at' : 'last_activity_at',
    equipes: (p.get('equipes') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  }

  try {
    if (fonte === 'planilha') {
      const status = statusPlanilha()
      return NextResponse.json({
        fonte,
        filtros: f,
        rotulos: {
          titulo: 'Vendas por atendente',
          origem: 'planilha de vendas',
          dimensao: 'Faturamento por equipe',
          dimensaoSub: 'Time responsavel registrado na planilha.',
          secundaria: 'Faturamento por hotel',
          secundariaSub: 'Deduzido dos rotulos cas / cos / pas / pos / tes da conversa.',
          perfis: 'Perfil de estadia e pacotes',
          perfisSub: 'Rotulos de periodo e de pacote nas vendas do periodo.',
          dataCampo: 'data da venda',
        },
        kpis: kpisPlanilha(f),
        atendentes: porAtendentePlanilha(f),
        canais: porEquipePlanilha(f),
        hoteis: porHotelPlanilha(f),
        serie: serieDiariaPlanilha(f),
        motivos: perfisPlanilha(f),
        vendas: ultimasVendasPlanilha(f),
        revisar: aRevisar(),
        opcoes: { atendentes: [], canais: listaEquipes() },
        banco: { total: status.total, ultima: null, periodo: [status.primeira, status.ultima] },
        geradoEm: Date.now(),
      })
    }

    return NextResponse.json({
      fonte,
      filtros: f,
      rotulos: {
        titulo: 'Vendas por atendente',
        origem: 'Chatwoot sincronizado',
        dimensao: 'Faturamento por canal',
        dimensaoSub: 'Cada caixa de entrada do Chatwoot.',
        secundaria: null,
        secundariaSub: null,
        perfis: 'Motivos de nao-venda',
        perfisSub: 'Campo "Nao Venda" das conversas sem valor faturado.',
        dataCampo: 'data da venda',
      },
      kpis: kpis(f),
      atendentes: porAtendente(f),
      canais: porCanal(f),
      hoteis: [],
      serie: serieDiaria(f),
      motivos: motivosNaoVenda(f),
      vendas: ultimasVendas(f),
      revisar: [],
      opcoes: { atendentes: listaAgentes(), canais: listaCanais() },
      banco: statusBanco(),
      geradoEm: Date.now(),
    })
  } catch (e) {
    return NextResponse.json({ erro: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

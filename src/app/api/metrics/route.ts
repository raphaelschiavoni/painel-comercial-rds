import '@/lib/boot'
import { NextRequest, NextResponse } from 'next/server'
import {
  kpis, leadsPorDia, leadsPorMes, listaAgentes, listaCanais, motivosNaoVenda, porAtendente, porCanal,
  serieDiaria, statusBanco, totalLeads, ultimasVendas, type Filters,
} from '@/lib/metrics'
import {
  aRevisar, coberturaPorMes, kpisPlanilha, lacunasAtendente, listaOrigens, perfisPlanilha,
  porAtendentePlanilha, porHotelPlanilha, porOrigemPlanilha, serieDiariaPlanilha,
  statusPlanilha, ultimasVendasPlanilha,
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

      // A planilha so registra quem FECHOU, entao o denominador nao existe
      // nela: o lead vem da conversa do Chatwoot. E o cruzamento que faltava
      // — demanda medida de um lado, venda confirmada do outro.
      const leads = totalLeads(f)
      const base = kpisPlanilha(f)

      return NextResponse.json({
        fonte,
        filtros: f,
        rotulos: {
          titulo: 'Ranking de vendas',
          origem: 'planilha de vendas',
          dimensao: 'Faturamento por origem do atendimento',
          dimensaoSub: 'RelayOn e o time terceirizado; Rede dos Sonhos, a equipe propria.',
          secundaria: 'Faturamento por hotel',
          secundariaSub: 'Deduzido dos rotulos cas / cos / pas / pos / tes da conversa.',
          perfis: 'Perfil de estadia e pacotes',
          perfisSub: 'Rotulos de periodo e de pacote nas vendas do periodo.',
          dataCampo: 'data da venda',
        },
        kpis: { ...base, leads, taxaConversao: leads ? base.vendas / leads : 0 },
        atendentes: porAtendentePlanilha(f),
        canais: porOrigemPlanilha(f),
        hoteis: porHotelPlanilha(f),
        serie: serieDiariaPlanilha(f),
        leadsSerie: leadsPorDia(f),
        leadsMes: leadsPorMes(f),
        cobertura: coberturaPorMes(f),
        motivos: perfisPlanilha(f),
        vendas: ultimasVendasPlanilha(f),
        revisar: aRevisar(),
        lacunas: lacunasAtendente(f),
        opcoes: { atendentes: [], canais: listaOrigens() },
        banco: { total: status.total, ultima: null, periodo: [status.primeira, status.ultima] },
        geradoEm: Date.now(),
      })
    }

    return NextResponse.json({
      fonte,
      filtros: f,
      rotulos: {
        titulo: 'Ranking de vendas',
        origem: 'planilha + venda recem-marcada no Chatwoot',
        dimensao: 'Faturamento por canal',
        dimensaoSub: 'Caixa de entrada do Chatwoot que originou a conversa.',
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
      leadsSerie: leadsPorDia(f),
      leadsMes: leadsPorMes(f),
      // Na aba Chatwoot a venda E a conversa, entao a cobertura e sempre total.
      cobertura: [],
      motivos: motivosNaoVenda(f),
      vendas: ultimasVendas(f),
      revisar: [],
      // A lacuna de atendente na planilha afeta as duas abas: o faturamento
      // vem da mesma planilha nos dois casos.
      lacunas: lacunasAtendente(f),
      opcoes: { atendentes: listaAgentes(), canais: listaCanais() },
      banco: statusBanco(),
      geradoEm: Date.now(),
    })
  } catch (e) {
    return NextResponse.json({ erro: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}

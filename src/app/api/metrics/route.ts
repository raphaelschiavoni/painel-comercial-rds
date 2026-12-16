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
import {
  janelaComRecuo, janelaMensal, onlinePorHotel, onlinePorMes, onlinePorMesEHotel,
  statusOnline, totalOnline,
} from '@/lib/metrics-online'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * De onde vem o faturamento da tela.
 *
 *   planilha -> atendimento humano, uma linha por venda (a planilha de vendas)
 *   chatwoot -> o mesmo, mais a venda recem-marcada que a planilha nao pegou
 *   online   -> a venda do site (Omnibees), fechada por mes e por hotel
 *   tudo     -> atendimento + online, que e o faturamento da rede inteira
 */
const FONTES = ['planilha', 'chatwoot', 'online', 'tudo'] as const
type Fonte = (typeof FONTES)[number]

function nums(v: string | null): number[] {
  if (!v) return []
  return v.split(',').map(Number).filter((n) => Number.isFinite(n))
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const agora = Math.floor(Date.now() / 1000)
  const dias = Number(p.get('dias') ?? 30)
  const pedida = p.get('fonte') as Fonte | null
  const fonte: Fonte = pedida && FONTES.includes(pedida) ? pedida : 'planilha'

  const f: Filters = {
    from: Number(p.get('de') ?? agora - dias * 86400),
    to: Number(p.get('ate') ?? agora),
    inboxIds: nums(p.get('canais')),
    agentIds: nums(p.get('atendentes')),
    dateField: p.get('campo') === 'created_at' ? 'created_at' : 'last_activity_at',
    equipes: (p.get('equipes') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  }

  try {
    // ================================================================
    // Venda online: so o que o grao mensal permite.
    //
    // Sem serie diaria, sem ranking de atendente, sem ticket medio e sem
    // lead: a Omnibees publica um total por hotel por mes e mais nada.
    // Esses campos vao vazios de proposito, e a tela esconde as secoes que
    // dependem deles em vez de mostrar zero como se fosse medicao.
    // ================================================================
    if (fonte === 'online') {
      // Periodo sem nenhum mes fechado recua para o ultimo publicado. A tela
      // diz que recuou — ver janelaComRecuo().
      const { meses, recuoDe } = janelaComRecuo(f)
      const st = statusOnline()
      const faturamento = totalOnline(meses)
      const porMes = onlinePorMes(meses)

      return NextResponse.json({
        fonte,
        filtros: f,
        janelaMeses: meses,
        recuoDe,
        rotulos: {
          titulo: 'Venda online',
          origem: 'planilha da Omnibees',
          dimensao: 'Faturamento online por hotel',
          dimensaoSub: 'Soma dos meses do recorte, como a Omnibees publica.',
          secundaria: null,
          secundariaSub: null,
          perfis: '',
          perfisSub: '',
          dataCampo: 'mes de competencia',
        },
        kpis: {
          faturamento,
          // Zero porque NAO SE SABE, nao porque e zero. A tela nao mostra
          // cartao de venda nem de ticket nesta fonte.
          vendas: 0, ticketMedio: 0, conversas: 0, leads: 0, taxaConversao: 0, reservas: 0,
          semAtendenteValor: 0, semAtendenteVendas: 0, vendasSemValor: 0,
          orcamentos: 0, orcamentosValor: 0, soChatwootVendas: 0, soChatwootValor: 0,
        },
        atendentes: [],
        canais: [],
        hoteis: [],
        serie: [],
        leadsSerie: [],
        leadsMes: [],
        cobertura: [],
        online: porMes,
        onlineHoteis: onlinePorHotel(meses),
        onlineMesHotel: onlinePorMesEHotel(meses),
        motivos: [],
        vendas: [],
        revisar: [],
        lacunas: [],
        opcoes: { atendentes: [], canais: [] },
        banco: { total: st.linhas, ultima: null, periodo: [st.primeiro, st.ultimo] },
        geradoEm: Date.now(),
      })
    }

    // ================================================================
    // Tudo junto: atendimento + online.
    //
    // O atendimento e consultado na janela ESTICADA ate meses inteiros, a
    // mesma que a venda online usa. Comparar o mes fechado da Omnibees com
    // meio mes de atendimento inflaria a participacao do online.
    // ================================================================
    if (fonte === 'tudo') {
      // Sem recuo aqui de proposito: somar o atendimento de dezembro com a
      // venda online de novembro seria mentira.
      const { meses, filtros: fm } = janelaMensal(f)
      const status = statusPlanilha()
      const leads = totalLeads(fm)
      const base = kpisPlanilha(fm)

      return NextResponse.json({
        fonte,
        filtros: fm,
        janelaMeses: meses,
        recuoDe: null,
        rotulos: {
          titulo: 'Faturamento da rede',
          origem: 'planilha de vendas + Omnibees',
          dimensao: 'Faturamento por origem do atendimento',
          dimensaoSub: 'So o atendimento humano. A venda online nao tem atendente.',
          secundaria: 'Faturamento por hotel (atendimento)',
          secundariaSub: 'Deduzido dos rotulos cas / cos / pas / pos / tes da conversa.',
          perfis: 'Perfil de estadia e pacotes',
          perfisSub: 'Rotulos de periodo e de pacote nas vendas de atendimento.',
          dataCampo: 'mes de competencia',
        },
        kpis: { ...base, leads, taxaConversao: leads ? base.vendas / leads : 0 },
        atendentes: porAtendentePlanilha(fm),
        canais: porOrigemPlanilha(fm),
        hoteis: porHotelPlanilha(fm),
        serie: serieDiariaPlanilha(fm),
        leadsSerie: leadsPorDia(fm),
        leadsMes: leadsPorMes(fm),
        cobertura: coberturaPorMes(fm),
        online: onlinePorMes(meses),
        onlineHoteis: onlinePorHotel(meses),
        onlineMesHotel: onlinePorMesEHotel(meses),
        motivos: perfisPlanilha(fm),
        vendas: ultimasVendasPlanilha(fm),
        revisar: aRevisar(),
        lacunas: lacunasAtendente(fm),
        opcoes: { atendentes: [], canais: listaOrigens() },
        banco: { total: status.total, ultima: null, periodo: [status.primeira, status.ultima] },
        geradoEm: Date.now(),
      })
    }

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
        janelaMeses: null,
        recuoDe: null,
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
        online: [],
        onlineHoteis: [],
        onlineMesHotel: [],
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
      janelaMeses: null,
      recuoDe: null,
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
      online: [],
      onlineHoteis: [],
      onlineMesHotel: [],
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

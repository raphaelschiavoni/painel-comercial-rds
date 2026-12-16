'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BarList } from '@/components/BarList'
import { TimeSeries } from '@/components/TimeSeries'
import { Icone, type NomeIcone } from '@/components/Icone'
import { brl, brl2, hora as fmtHora, num, pct, quando as fmtQuando } from '@/lib/format'

/**
 * De onde vem o faturamento da tela.
 *
 *   planilha -> atendimento humano, uma linha por venda
 *   chatwoot -> o mesmo, mais a venda recem-marcada que a planilha nao pegou
 *   online   -> a venda do site (Omnibees), fechada por mes e por hotel
 *   tudo     -> atendimento + online, o faturamento da rede inteira
 */
type Fonte = 'planilha' | 'chatwoot' | 'online' | 'tudo'

interface Dimensao {
  id: number | null; nome: string; faturamento: number; vendas: number
  conversas: number; ticketMedio: number
}

interface Resposta {
  fonte: Fonte
  /** Recorte efetivo quando a fonte e mensal: a janela esticada ate meses
   *  inteiros. Null nas fontes que trabalham por dia. */
  janelaMeses: { de: string; ate: string } | null
  /** Preenchido quando o periodo pedido nao tinha nenhum mes publicado e a
   *  janela recuou: guarda o que foi PEDIDO, para a tela avisar. */
  recuoDe: { de: string; ate: string } | null
  rotulos: {
    origem: string; dimensao: string; dimensaoSub: string
    secundaria: string | null; secundariaSub: string | null
    perfis: string; perfisSub: string; dataCampo: string
  }
  kpis: {
    faturamento: number; vendas: number; ticketMedio: number; conversas: number
    leads: number; taxaConversao: number; reservas: number
    semAtendenteValor: number; semAtendenteVendas: number; vendasSemValor: number
    orcamentos: number; orcamentosValor: number
    soChatwootVendas: number; soChatwootValor: number
  }
  atendentes: { id: number | null; nome: string; equipe?: string | null; daPlanilha?: boolean; saiu?: boolean; faturamento: number; vendas: number; conversas: number; ticketMedio: number; taxaConversao: number; participacao: number }[]
  canais: Dimensao[]
  hoteis: Dimensao[]
  serie: { dia: string; faturamento: number; vendas: number; conversas: number }[]
  /** Demanda por dia: pessoas distintas que abriram conversa. */
  leadsSerie: { dia: string; leads: number; conversas: number }[]
  /** Demanda por mes. Nao e a soma da serie diaria — ver leadsPorMes(). */
  leadsMes: { mes: string; leads: number; conversas: number }[]
  /** Quantas vendas do mes tem conversa conhecida: sem isso a taxa mente. */
  cobertura: { mes: string; vendas: number; comConversa: number }[]
  /** Venda online por mes. Nao tem dia: a Omnibees publica o mes fechado. */
  online: { mes: string; valor: number }[]
  /** Venda online por hotel. `vendas` e `ticketMedio` vem zerados porque a
   *  fonte nao conta reserva - ver metrics-online.ts. */
  onlineHoteis: Dimensao[]
  /** A matriz crua mes x hotel, do jeito que a planilha publica. */
  onlineMesHotel: { mes: string; hotel: string; valor: number }[]
  motivos: { motivo: string; total: number }[]
  vendas: { id: number; contato: string | null; atendente: string | null; canal: string | null; valor: number; reserva: string | null; quando: number | string; status: string | null }[]
  revisar: { id: string; cliente: string | null; atendente: string | null; valor: number; data_venda: string | null; url: string | null }[]
  /** Meses do periodo em que a planilha deixou a coluna Atendente vazia. */
  lacunas: string[]
  opcoes: { atendentes: { id: number; name: string }[]; canais: { id: number; name: string }[] }
  banco: { total: number; ultima: number | null; periodo?: (string | null)[] }
  geradoEm: number
  erro?: string
}

const PERIODOS = [
  { d: 7, r: '7 dias' }, { d: 15, r: '15 dias' }, { d: 30, r: '30 dias' },
  { d: 90, r: '90 dias' }, { d: 180, r: '6 meses' }, { d: 365, r: '12 meses' },
]

/** aaaa-mm-dd no fuso de quem olha — toISOString() usa UTC e vira o dia errado
 *  de madrugada no Brasil. */
function iso(d: Date): string {
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** aaaa-mm -> "abr/26", que cabe no rotulo da barra. */
function mesCurto(s: string): string {
  const [a, m] = s.split('-')
  return `${MESES[Number(m) - 1] ?? m}/${a.slice(2)}`
}

/**
 * Todos os meses de um intervalo, inclusive as duas pontas.
 *
 * Serve para o mes sem numero publicado ainda aparecer como linha. Um mes que
 * some da tabela some sem explicacao — e o que costuma faltar e justamente o
 * mes corrente, que e o que mais se olha.
 */
function mesesEntre(de: string, ate: string): string[] {
  const out: string[] = []
  let [a, m] = de.split('-').map(Number)
  // Teto de seguranca: a janela vem do servidor, mas um valor torto nao pode
  // virar laco infinito dentro do render.
  for (let i = 0; i < 600; i++) {
    const chave = `${a}-${String(m).padStart(2, '0')}`
    out.push(chave)
    if (chave >= ate) break
    m++
    if (m > 12) { m = 1; a++ }
  }
  return out
}

/** aaaa-mm-dd -> dd/mm, para caber dentro da pilula de filtro. */
function curta(s: string): string {
  const [, m, d] = s.split('-')
  return `${d}/${m}`
}

/** Recortes que a diretoria pede de cor: o mes fechado e o mes corrente. */
const ATALHOS: { r: string; calc: () => [string, string] }[] = [
  {
    r: 'Este mes',
    calc: () => {
      const h = new Date()
      return [iso(new Date(h.getFullYear(), h.getMonth(), 1)), iso(h)]
    },
  },
  {
    r: 'Mes passado',
    calc: () => {
      const h = new Date()
      // Dia 0 do mes atual e o ultimo dia do mes anterior.
      return [iso(new Date(h.getFullYear(), h.getMonth() - 1, 1)), iso(new Date(h.getFullYear(), h.getMonth(), 0))]
    },
  },
  {
    r: 'Este ano',
    calc: () => {
      const h = new Date()
      return [iso(new Date(h.getFullYear(), 0, 1)), iso(h)]
    },
  },
]

// Trocar em NEXT_PUBLIC_PAINEL_TITULO no .env — nao precisa mexer no codigo.
const TITULO = process.env.NEXT_PUBLIC_PAINEL_TITULO || 'Painel Comercial'

// Ritmo com que a tela pede numeros novos. Nao toca no Chatwoot: le o banco
// local. O SSE continua avisando na hora que uma sincronizacao trouxe algo.
const POLL_SEG = Math.max(30, Number(process.env.NEXT_PUBLIC_POLL_SEGUNDOS) || 300)

interface Cartao {
  rotulo: string
  valor: string
  nota: string
  cor: string
  icone: NomeIcone
  ajuda: string
}

export default function Painel() {
  const [fonte, setFonte] = useState<Fonte>('planilha')
  const [dias, setDias] = useState(90)
  const [calendario, setCalendario] = useState(false)
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [recorte, setRecorte] = useState('')
  const [verAvisos, setVerAvisos] = useState(false)
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aoVivo, setAoVivo] = useState(false)
  const [atualizando, setAtualizando] = useState(false)
  /** Numero da consulta mais recente: resposta atrasada de consulta antiga e
   *  descartada em vez de sobrescrever a tela. */
  const emVoo = useRef(0)

  const hoje = useMemo(() => iso(new Date()), [])

  // So vale como intervalo quando as duas pontas existem. Invertido, a gente
  // troca em vez de nao mostrar nada.
  const intervalo = useMemo(() => {
    if (!calendario || !de || !ate) return null
    return de <= ate ? { de, ate } : { de: ate, ate: de }
  }, [calendario, de, ate])

  const query = useMemo(() => {
    const p = new URLSearchParams({ fonte })
    if (intervalo) {
      // O painel conta a venda pelo dia inteiro, de 00:00 a 23:59 em UTC — o
      // mesmo corte que janelaVenda() usa no servidor.
      p.set('de', String(Math.floor(Date.parse(`${intervalo.de}T00:00:00Z`) / 1000)))
      p.set('ate', String(Math.floor(Date.parse(`${intervalo.ate}T23:59:59Z`) / 1000)))
    } else {
      p.set('dias', String(dias))
    }
    // Mesma divisao de `porOrigem`, mas pela fonte PEDIDA: a query sai antes
    // da resposta chegar.
    if (recorte) p.set(fonte === 'chatwoot' ? 'canais' : 'equipes', recorte)
    return p.toString()
  }, [dias, intervalo, recorte, fonte])

  // Abrir o calendario ja com a janela que estava selecionada: evita a tela
  // piscar vazia enquanto ele escolhe a primeira data.
  function alternarCalendario() {
    if (!calendario && (!de || !ate)) {
      setDe(iso(new Date(Date.now() - dias * 86400000)))
      setAte(hoje)
    }
    setCalendario(!calendario)
  }

  // Antes isso tinha uma trava "ja tem consulta no ar, desiste". Com o
  // calendario a troca de periodo e rapida demais: a consulta nova caia fora e
  // a tela ficava mostrando o recorte velho ate o poll de 5 min. Agora toda
  // consulta sai, e so a mais recente escreve na tela.
  const buscar = useCallback(async () => {
    const meu = ++emVoo.current
    setAtualizando(true)
    try {
      const r = await fetch(`/api/metrics?${query}`, { cache: 'no-store' })
      const j: Resposta = await r.json()
      if (meu !== emVoo.current) return
      if (j.erro) { setErro(j.erro); return }
      setErro(null)
      setDados(j)
    } catch (e) {
      if (meu !== emVoo.current) return
      setErro(e instanceof Error ? e.message : String(e))
    } finally {
      if (meu === emVoo.current) setAtualizando(false)
    }
  }, [query])

  // A espera curta junta as tres mudancas que um campo de data dispara
  // enquanto a pessoa escolhe dia, mes e ano.
  useEffect(() => {
    const t = setTimeout(() => void buscar(), 150)
    return () => clearTimeout(t)
  }, [buscar])

  // O SSE avisa na hora que uma sincronizacao trouxe dado novo; o intervalo e
  // so rede de seguranca. Nenhum dos dois fala com o Chatwoot — ambos leem o
  // banco local, que o agendador atualiza no ritmo configurado.
  useEffect(() => {
    const es = new EventSource('/api/stream')
    es.onopen = () => setAoVivo(true)
    es.onerror = () => setAoVivo(false)
    es.onmessage = (e) => { if (e.data !== 'ping' && e.data !== 'conectado') void buscar() }
    const t = setInterval(() => void buscar(), POLL_SEG * 1000)
    return () => { es.close(); clearInterval(t) }
  }, [buscar])

  // Trocar de fonte zera o recorte: equipe e canal sao dimensoes diferentes.
  function trocarFonte(f: Fonte) { setFonte(f); setRecorte('') }

  async function sair() {
    await fetch('/api/logout', { method: 'POST' })
    window.location.href = '/login'
  }

  // O tema vivo e o que o script do layout ja escreveu no <html>; aqui so
  // espelhamos para o botao saber qual icone mostrar.
  const [escuro, setEscuro] = useState(false)
  useEffect(() => { setEscuro(document.documentElement.dataset.theme === 'dark') }, [])

  function trocarTema() {
    const novo = !escuro
    document.documentElement.dataset.theme = novo ? 'dark' : 'light'
    try { localStorage.setItem('painel-tema', novo ? 'escuro' : 'claro') } catch { /* navegador sem storage: vale so esta sessao */ }
    setEscuro(novo)
  }

  const k = dados?.kpis
  const r = dados?.rotulos
  const planilha = dados?.fonte === 'planilha'
  const soOnline = dados?.fonte === 'online'
  const tudo = dados?.fonte === 'tudo'
  /** Fonte cujo grao e o mes: a venda online nao existe por dia. */
  const mensal = soOnline || tudo
  /** Onde o atendente, a venda e a conversa existem como numero. */
  const temAtendimento = !soOnline
  /**
   * Em que dimensao o recorte lateral corta.
   *
   * Tudo que sai da planilha de vendas - inclusive "tudo junto" - corta por
   * ORIGEM do atendimento (RelayOn ou Rede dos Sonhos), que e um nome. So a
   * fonte Chatwoot corta por CANAL, que e um id de caixa de entrada. Trocar
   * um pelo outro manda o nome onde o servidor espera id e o filtro nao
   * encontra nada.
   */
  const porOrigem = dados?.fonte !== 'chatwoot'

  const comVenda = dados?.atendentes.filter((a) => a.nome !== 'Sem atendente' && a.vendas > 0).length ?? 0

  /**
   * Leads e vendas lado a lado, mes a mes.
   *
   * As vendas somam a serie diaria — soma de soma e exata. Os leads NAO:
   * vem da consulta mensal propria, senao quem escreveu em dois dias viraria
   * duas pessoas no mes.
   */
  const meses = useMemo(() => {
    const venda = new Map<string, { vendas: number; faturamento: number }>()
    for (const d of dados?.serie ?? []) {
      const k = d.dia.slice(0, 7)
      const a = venda.get(k) ?? { vendas: 0, faturamento: 0 }
      a.vendas += d.vendas
      a.faturamento += d.faturamento
      venda.set(k, a)
    }
    // Recorte pela janela pedida. A conversa e datada no fuso de Brasilia e a
    // janela chega em UTC, entao uma conversa da virada aparece no mes
    // anterior: numa consulta de janeiro a agosto surgia uma linha "dez/25"
    // com 9 leads e nenhuma venda, que virava uma barra de 0% no grafico.
    const ini = intervalo ? intervalo.de : iso(new Date(Date.now() - dias * 86400000))
    const fim = intervalo ? intervalo.ate : hoje
    // Nas fontes mensais quem define o recorte e o servidor, que esticou a
    // janela ate meses inteiros. Aplicar o recorte do cliente por cima
    // cortaria justamente os meses das pontas que ele acabou de incluir.
    const jm = dados?.janelaMeses
    const dentro = jm
      ? (m: string) => m >= jm.de && m <= jm.ate
      : (m: string) => m >= ini.slice(0, 7) && m <= fim.slice(0, 7)

    const chaves = new Set([
      ...venda.keys(),
      ...(dados?.leadsMes ?? []).map((m) => m.mes),
      ...(dados?.online ?? []).map((m) => m.mes),
    ])
    // Na fonte mensal, todo mes da janela entra — inclusive o que a Omnibees
    // ainda nao publicou. Ele aparece marcado, em vez de desaparecer.
    if (jm) for (const m of mesesEntre(jm.de, jm.ate)) chaves.add(m)
    return [...chaves].filter(dentro).sort().map((mes) => {
      const v = venda.get(mes) ?? { vendas: 0, faturamento: 0 }
      const l = dados?.leadsMes.find((m) => m.mes === mes)
      const cob = dados?.cobertura.find((c) => c.mes === mes)
      const leads = l?.leads ?? 0
      const online = dados?.online.find((m) => m.mes === mes)?.valor ?? 0
      // Sem cobertura informada (aba Chatwoot) a venda E a conversa, entao
      // vale 1. Com cobertura, e a fracao das vendas que tem conversa.
      const cobertura = cob ? (cob.vendas ? cob.comConversa / cob.vendas : 0) : 1
      return {
        mes,
        leads,
        vendas: v.vendas,
        faturamento: v.faturamento,
        online,
        total: v.faturamento + online,
        cobertura,
        // Abaixo de 90% das vendas com conversa conhecida, o denominador esta
        // furado e a divisao produz numero sem sentido — melhor nao exibir.
        medivel: leads > 0 && cobertura >= 0.9,
        conversao: leads ? v.vendas / leads : 0,
      }
    })
  }, [dados, intervalo, dias, hoje])

  const mesesRuins = meses.filter((m) => m.vendas > 0 && !m.medivel)
  const mesesBons = meses.filter((m) => m.medivel)

  // A taxa do periodo inteiro so vale se o periodo inteiro for medivel: um
  // unico mes sem conversas ja puxa o numero para cima.
  const conversaoConfiavel = meses.length > 0 && mesesRuins.length === 0

  // As duas pernas do faturamento, somadas sempre do mesmo recorte.
  //
  // Na fonte so-online o total vem do servidor, que ja somou a janela inteira;
  // nas outras ele sai dos meses, que o servidor recortou. Somar `dados.online`
  // cru puxaria mes de fora da janela efetiva.
  const onlineTotal = soOnline ? (k?.faturamento ?? 0) : meses.reduce((a, m) => a + m.online, 0)
  const atendimentoTotal = soOnline ? 0 : (k?.faturamento ?? 0)
  const faturamentoTotal = atendimentoTotal + onlineTotal
  const mesesComOnline = meses.filter((m) => m.online > 0)
  const melhorMes = [...mesesComOnline].sort((a, b) => b.online - a.online)[0]
  const maiorHotel = dados?.onlineHoteis[0]

  /** Um intervalo de meses escrito curto: "nov/26" ou "set/26 a dez/26". */
  const faixaMes = (j: { de: string; ate: string } | null | undefined) =>
    !j ? '' : j.de === j.ate ? mesCurto(j.de) : `${mesCurto(j.de)} a ${mesCurto(j.ate)}`

  /** O recorte que esta valendo de verdade, dito em mes. */
  const recorteMensal = faixaMes(dados?.janelaMeses)
  /** O que foi pedido, quando a janela teve de recuar. */
  const recuou = dados?.recuoDe ?? null

  // Faturamento e leads nao cabem no mesmo eixo (milhoes contra dezenas),
  // entao viram dois graficos com a mesma grade de dias.
  const serieFaturamento = useMemo(
    () => (dados?.serie ?? []).map((d) => ({
      dia: d.dia,
      valor: d.faturamento,
      dica: (
        <>
          <div><b>{brl(d.faturamento)}</b></div>
          <div className="muted">{num(d.vendas)} venda(s) · {num(d.conversas)} conversa(s)</div>
        </>
      ),
    })),
    [dados],
  )

  const serieLeads = useMemo(
    () => (dados?.leadsSerie ?? []).map((d) => ({
      dia: d.dia,
      valor: d.leads,
      dica: (
        <>
          <div><b>{num(d.leads)} pessoa(s)</b></div>
          <div className="muted">{num(d.conversas)} conversa(s) aberta(s)</div>
        </>
      ),
    })),
    [dados],
  )

  /** Colunas da matriz da venda online: um hotel por coluna. */
  const hoteisOnline = useMemo(
    () => [...new Set((dados?.onlineMesHotel ?? []).map((r) => r.hotel))].sort(),
    [dados],
  )

  /** mes -> hotel -> valor, para desenhar a matriz do jeito que a planilha
   *  publica. Celula ausente quer dizer "o hotel nao operava nesse mes", que
   *  nao e a mesma coisa que zero. */
  const matrizOnline = useMemo(() => {
    const m = new Map<string, Map<string, number>>()
    for (const r of dados?.onlineMesHotel ?? []) {
      const linha = m.get(r.mes) ?? new Map<string, number>()
      linha.set(r.hotel, (linha.get(r.hotel) ?? 0) + r.valor)
      m.set(r.mes, linha)
    }
    return m
  }, [dados])

  /** Os indicadores do topo, na ordem em que a diretoria le. */
  const cartoes: Cartao[] = !k
    ? []
    : soOnline
    ? [
        { rotulo: 'Faturamento online', valor: brl(onlineTotal),
          nota: recuou ? `${recorteMensal} - ultimo mes fechado` : (recorteMensal || 'no recorte'),
          cor: 'var(--i-dinheiro)', icone: 'dinheiro',
          ajuda: recuou
            ? `A Omnibees ainda nao publicou ${faixaMes(recuou)}, entao este numero e de ${recorteMensal}, o ultimo mes fechado. Ela publica o mes depois de virado.`
            : 'Soma dos meses de competencia no recorte, direto da planilha da Omnibees. A venda do site nao passa por atendente.' },
        { rotulo: 'Meses no recorte', valor: num(mesesComOnline.length), nota: 'com faturamento publicado', cor: 'var(--i-reserva)', icone: 'calendario',
          ajuda: 'A Omnibees publica o mes depois de fechado, entao o mes corrente costuma aparecer so no mes seguinte. Mes sem publicacao nao conta aqui.' },
        { rotulo: 'Media mensal', valor: brl(mesesComOnline.length ? onlineTotal / mesesComOnline.length : 0), nota: 'por mes publicado', cor: 'var(--i-ticket)', icone: 'grafico',
          ajuda: 'Faturamento online dividido pelos meses que tem numero publicado - nao pelos meses do calendario.' },
        { rotulo: 'Melhor mes', valor: melhorMes ? brl(melhorMes.online) : '—', nota: melhorMes ? mesCurto(melhorMes.mes) : 'sem dado no recorte', cor: 'var(--i-vendas)', icone: 'trofeu',
          ajuda: 'O mes de maior faturamento online dentro do recorte.' },
        { rotulo: 'Hoteis com venda', valor: num(dados?.onlineHoteis.length ?? 0), nota: 'no recorte', cor: 'var(--i-gente)', icone: 'casa',
          ajuda: 'Quantas casas da rede tiveram venda online no periodo. O Portal entrou so em outubro de 2025.' },
        { rotulo: 'Maior hotel', valor: maiorHotel ? pct(onlineTotal ? maiorHotel.faturamento / onlineTotal : 0) : '—', nota: maiorHotel?.nome ?? 'sem dado no recorte', cor: 'var(--i-media)', icone: 'porcento',
          ajuda: 'Participacao da casa que mais vendeu online no recorte.' },
      ]
    : tudo
    ? [
        { rotulo: 'Faturamento total', valor: brl(faturamentoTotal), nota: recorteMensal || 'atendimento + online', cor: 'var(--i-dinheiro)', icone: 'dinheiro',
          ajuda: 'Atendimento humano (planilha de vendas) mais venda online (Omnibees). Conferido: as duas fontes nao se sobrepoem - a aba do Follow da planilha da Omnibees bate ao centavo com a planilha de vendas, e a aba "Total" dela e justamente a soma das duas.' },
        { rotulo: 'Atendimento', valor: brl(atendimentoTotal), nota: `${num(k.vendas)} vendas fechadas`, cor: 'var(--i-vendas)', icone: 'conversa',
          ajuda: 'Venda com atendente: a planilha de vendas, uma linha por venda.' },
        { rotulo: 'Venda online', valor: brl(onlineTotal), nota: `${num(mesesComOnline.length)} mes(es) publicado(s)`, cor: 'var(--i-reserva)', icone: 'casa',
          ajuda: 'Reserva fechada no site pela Omnibees, sem passar por atendente. Vem fechada por mes - nao existe por dia.' },
        { rotulo: 'Participacao do online', valor: pct(faturamentoTotal ? onlineTotal / faturamentoTotal : 0), nota: 'do faturamento da rede', cor: 'var(--i-media)', icone: 'porcento',
          ajuda: 'Quanto do faturamento total entrou sozinho pelo site. E o numero que diz se vale investir mais no motor de reserva ou na equipe.' },
        { rotulo: 'Ticket medio', valor: brl(k.ticketMedio), nota: 'so do atendimento', cor: 'var(--i-ticket)', icone: 'etiqueta',
          ajuda: 'So do atendimento. A Omnibees nao informa quantas reservas foram, entao nao da para calcular ticket da venda online.' },
        { rotulo: 'Leads', valor: num(k.leads), nota: 'pessoas que procuraram', cor: 'var(--i-conversa)', icone: 'gente',
          ajuda: 'Pessoas distintas que abriram conversa num canal comercial do Chatwoot. Mede a demanda do atendimento; quem reserva direto no site nao abre conversa e nao aparece aqui.' },
        { rotulo: 'Conversao do atendimento',
          valor: conversaoConfiavel ? pct(k.taxaConversao) : '—',
          nota: conversaoConfiavel ? 'vendas sobre leads' : 'periodo sem conversa para parte das vendas',
          cor: conversaoConfiavel ? 'var(--i-media)' : 'var(--i-falha)', icone: 'porcento',
          ajuda: 'Vendas de atendimento sobre os leads do mesmo periodo. A venda online fica fora dos dois lados da conta: ela nao tem lead e nao tem atendente.' },
        { rotulo: 'Meses no recorte', valor: num(meses.length), nota: recorteMensal || 'no recorte', cor: 'var(--i-alerta)', icone: 'calendario',
          ajuda: 'O recorte cresce ate meses inteiros quando a venda online entra na conta: a Omnibees so publica o mes fechado, e ratear por dia seria numero inventado.' },
      ]
    : planilha
    ? [
        { rotulo: 'Faturamento', valor: brl(k.faturamento), nota: `${num(k.vendas)} vendas no periodo`, cor: 'var(--i-dinheiro)', icone: 'dinheiro',
          ajuda: 'Soma do campo Valor da planilha, contando cada venda uma vez.' },
        { rotulo: 'Vendas fechadas', valor: num(k.vendas), nota: 'linhas de venda no periodo', cor: 'var(--i-vendas)', icone: 'carrinho',
          ajuda: 'Uma venda por linha da planilha. Duas linhas iguais contam duas vezes quando as abas concordam.' },
        { rotulo: 'Ticket medio', valor: brl(k.ticketMedio), nota: 'por venda fechada', cor: 'var(--i-ticket)', icone: 'etiqueta',
          ajuda: 'Faturamento dividido pelo numero de vendas.' },
        { rotulo: 'Leads', valor: num(k.leads), nota: 'pessoas que procuraram no periodo', cor: 'var(--i-conversa)', icone: 'gente',
          ajuda: 'Pessoas distintas que abriram conversa num canal comercial do Chatwoot, contadas pelo dia em que chegaram. Caixas de RH e Compras ficam de fora. Este numero nao sai da planilha: a planilha so registra quem fechou.' },
        { rotulo: 'Taxa de conversao',
          valor: conversaoConfiavel ? pct(k.taxaConversao) : '—',
          nota: conversaoConfiavel ? 'vendas sobre leads do periodo' : 'periodo sem conversa para parte das vendas',
          cor: conversaoConfiavel ? 'var(--i-media)' : 'var(--i-falha)', icone: 'porcento',
          ajuda: conversaoConfiavel
            ? 'Vendas da planilha divididas pelas pessoas que procuraram no mesmo periodo. E a taxa DO PERIODO: quem chegou no fim do mes talvez feche no mes seguinte e ainda assim conta no denominador de agora.'
            : 'Escondida de proposito. Parte das vendas do periodo nao tem a conversa correspondente no banco do Chatwoot, entao o denominador esta incompleto e a divisao daria um numero maior que a realidade — em alguns meses, acima de 100%. A tabela "Demanda e conversao por mes" mostra mes a mes qual parte e confiavel.' },
        { rotulo: 'Reservas', valor: num(k.reservas), nota: 'numeros de reserva distintos', cor: 'var(--i-reserva)', icone: 'calendario',
          ajuda: 'Conta numeros de reserva diferentes. So e confiavel de julho/2026 em diante — antes disso a coluna Reserva estava vazia.' },
        { rotulo: 'Atendentes com venda', valor: num(comVenda), nota: 'no periodo selecionado', cor: 'var(--i-gente)', icone: 'gente',
          ajuda: 'Quantas pessoas diferentes fecharam ao menos uma venda. Grafias do mesmo nome ja vem unidas.' },
        { rotulo: 'Sem atendente', valor: brl(k.semAtendenteValor), nota: `${num(k.semAtendenteVendas)} venda(s) fora do ranking`, cor: k.semAtendenteVendas > 0 ? 'var(--i-alerta)' : 'var(--i-reserva)', icone: 'alerta',
          ajuda: 'Vendas com a coluna Atendente vazia na planilha. Entram no faturamento, mas em nenhum ranking.' },
      ]
    : [
        { rotulo: 'Faturamento', valor: brl(k.faturamento), nota: `${num(k.vendas)} vendas no periodo`, cor: 'var(--i-dinheiro)', icone: 'dinheiro',
          ajuda: 'Soma do campo Valor Faturado das conversas com rotulo de venda.' },
        { rotulo: 'Vendas fechadas', valor: num(k.vendas), nota: 'conversas com rotulo de venda', cor: 'var(--i-vendas)', icone: 'carrinho',
          ajuda: 'Conversas marcadas com o rotulo de venda no Chatwoot.' },
        { rotulo: 'Ticket medio', valor: brl(k.ticketMedio), nota: 'por venda fechada', cor: 'var(--i-ticket)', icone: 'etiqueta',
          ajuda: 'Faturamento dividido pelo numero de vendas.' },
        { rotulo: 'Leads', valor: num(k.leads), nota: `${num(k.conversas)} conversas`, cor: 'var(--i-reserva)', icone: 'gente',
          ajuda: 'Pessoas distintas que abriram conversa no periodo.' },
        { rotulo: 'Taxa de conversao', valor: pct(k.taxaConversao), nota: 'vendas sobre leads', cor: 'var(--i-ticket)', icone: 'porcento',
          ajuda: 'Vendas divididas por leads do mesmo periodo.' },
        { rotulo: 'Conversas', valor: num(k.conversas), nota: 'atendimentos no periodo', cor: 'var(--i-conversa)', icone: 'conversa',
          ajuda: 'Total de conversas, com venda ou sem.' },
        { rotulo: 'Orcamentos', valor: brl(k.orcamentosValor), nota: `${num(k.orcamentos)} sem rotulo de venda`, cor: 'var(--i-alerta)', icone: 'etiqueta',
          ajuda: 'Conversas com Valor Faturado preenchido mas sem o rotulo de venda. Ficam fora do faturamento.' },
        { rotulo: 'Sem atendente', valor: brl(k.semAtendenteValor), nota: `${num(k.semAtendenteVendas)} venda(s) fora do ranking`, cor: k.semAtendenteVendas > 0 ? 'var(--i-falha)' : 'var(--i-reserva)', icone: 'alerta',
          ajuda: 'Vendas sem atendente atribuido no Chatwoot.' },
      ]

  const alertas: string[] = []
  // Mes que a Omnibees ainda nao publicou vem antes de tudo nas fontes que
  // somam o online: sem esse aviso, o mes corrente parece simplesmente ter
  // vendido menos, quando na verdade metade do numero ainda nao existe.
  if (recuou) {
    // Quando a janela recuou, nao ha "mes sem publicacao" para listar: a tela
    // trocou de periodo, e e ISSO que precisa estar escrito.
    alertas.push(
      `Voce pediu ${faixaMes(recuou)}, e a Omnibees ainda nao publicou esse periodo - ela fecha o mes depois de virado. ` +
      `Para a tela nao ficar so com zeros, os numeros abaixo sao de ${recorteMensal}, o ultimo mes publicado.`,
    )
  } else if (mensal) {
    const semOnline = meses.filter((m) => m.online === 0)
    if (semOnline.length > 0) {
      alertas.push(
        `A venda online ainda nao foi publicada em ${semOnline.length} mes(es) do recorte ` +
        `(${semOnline.map((m) => mesCurto(m.mes)).join(', ')}). ` +
        (tudo
          ? 'O total desses meses esta so com o atendimento, entao aparece menor do que vai ficar. A Omnibees publica o mes depois de fechado.'
          : 'A Omnibees publica o mes depois de fechado - o mes corrente costuma sair so no mes seguinte.'),
      )
    }
  }
  // Mes com a coluna Atendente vazia vem primeiro: enquanto isso nao for
  // corrigido na planilha, o ranking daquele mes nao tem como existir.
  if (dados?.lacunas.length) {
    alertas.push(
      `O ranking de atendente nao cobre o periodo todo. ${dados.lacunas.join('; ')}. Preencher a coluna Atendente na planilha resolve.`,
    )
  }
  // Vem antes do aviso de atendente: enquanto a conversa nao estiver no banco,
  // nao existe funil nenhum para aquele mes — nem taxa, nem valor por lead.
  if (mesesRuins.length > 0) {
    const pior = [...mesesRuins].sort((a, b) => a.cobertura - b.cobertura)[0]
    alertas.push(
      `Sem taxa de conversao em ${mesesRuins.length} mes(es) do periodo (${mesesRuins.map((m) => mesCurto(m.mes)).join(', ')}): ` +
      `essas vendas estao na planilha mas a conversa que as gerou nao esta no banco do Chatwoot - em ${mesCurto(pior.mes)} so ${pct(pior.cobertura)} das vendas tem conversa. ` +
      `Sem a conversa nao da para contar a pessoa que procurou, entao o denominador fica menor que o numerador. Rodar a carga historica do Chatwoot nesses meses resolve.`,
    )
  }
  if (k && k.semAtendenteVendas > 0) {
    alertas.push(
      planilha
        ? `${num(k.semAtendenteVendas)} venda(s) somando ${brl(k.semAtendenteValor)} estao com a coluna Atendente vazia na planilha - nao entram no ranking de ninguem.`
        : `${num(k.semAtendenteVendas)} venda(s) somando ${brl(k.semAtendenteValor)} estao sem atendente atribuido no Chatwoot - esse valor nao entra no ranking de ninguem.`,
    )
  }
  if (k && k.vendasSemValor > 0 && !planilha) {
    alertas.push(`${num(k.vendasSemValor)} conversa(s) tem o rotulo de venda mas o campo Valor Faturado vazio - faturamento subestimado.`)
  }
  if (k && k.orcamentos > 0 && !planilha) {
    alertas.push(
      `${num(k.orcamentos)} conversa(s) somando ${brl(k.orcamentosValor)} tem Valor Faturado preenchido sem o rotulo de venda - tratadas como orcamento e fora do faturamento.`,
    )
  }
  // O pedaco "tempo real": venda ja marcada no Chatwoot que a planilha ainda
  // nao registrou. Fica dito em voz alta porque a data dessa venda e a ultima
  // atividade da conversa, nao uma data de venda de verdade.
  if (k && k.soChatwootVendas > 0 && !planilha) {
    alertas.push(
      `${num(k.soChatwootVendas)} venda(s) somando ${brl(k.soChatwootValor)} estao marcadas no Chatwoot mas ainda nao entraram na planilha - datadas pela ultima atividade da conversa.`,
    )
  }

  return (
    <div className="shell">
      <nav className="rail" aria-label="Secoes do painel">
        {/* Simbolo extraido do logotipo oficial; fundo transparente, entao
            assenta igual na trilha escura. */}
        <img src="/logo-rds.png" alt="Rede dos Sonhos" width={34} height={24} className="rail-marca" style={{ height: 24, width: 'auto' }} />
        {/* So entra o atalho de secao que existe na fonte escolhida: ancora
            para secao escondida e um clique que nao faz nada. */}
        <a href="#visao" title="Visao geral"><Icone nome="casa" tamanho={19} /></a>
        {temAtendimento && <a href="#tempo" title="Faturamento por dia"><Icone nome="grafico" tamanho={19} /></a>}
        {mensal && <a href="#online" title="Venda online"><Icone nome="carrinho" tamanho={19} /></a>}
        {temAtendimento && <a href="#leads" title="Leads e conversao"><Icone nome="conversa" tamanho={19} /></a>}
        {temAtendimento && <a href="#ranking" title="Ranking de atendentes"><Icone nome="trofeu" tamanho={19} /></a>}
        {temAtendimento && <a href="#vendas" title="Ultimas vendas"><Icone nome="lista" tamanho={19} /></a>}
        {!!dados?.revisar.length && <a href="#revisar" title="A revisar"><Icone nome="banco" tamanho={19} /></a>}
        <button className="empurra" onClick={trocarTema} title={escuro ? 'Usar tema claro' : 'Usar tema escuro'}>
          <Icone nome={escuro ? 'sol' : 'lua'} tamanho={19} />
        </button>
        <button onClick={sair} title="Sair"><Icone nome="sair" tamanho={19} /></button>
      </nav>

      <div style={{ minWidth: 0 }}>
        <header className="topbar">
          <h1>{TITULO}</h1>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--ink-muted)' }}>
            <span className="live-dot" data-off={!aoVivo} />
            {aoVivo ? `atualiza a cada ${Math.round(POLL_SEG / 60)} min` : 'reconectando'}
            {dados && <> · {fmtHora(dados.geradoEm)}</>}
            {r && <> · fonte: {r.origem}</>}
            {atualizando && ' · sincronizando'}
          </span>
          <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-muted)' }}>
            {dados ? `${num(dados.banco.total)} ${soOnline ? 'linhas de venda online' : tudo || planilha ? 'vendas na base' : 'conversas na base'}` : ''}
            {dados?.banco.periodo?.[0] && ` · ${dados.banco.periodo[0]} a ${dados.banco.periodo[1]}`}
          </span>
          <button className="chip so-mobile" style={{ padding: '4px 9px', fontSize: 12 }} onClick={trocarTema} aria-label={escuro ? 'Usar tema claro' : 'Usar tema escuro'}>
            <Icone nome={escuro ? 'sol' : 'lua'} tamanho={14} />
          </button>
          <button className="chip so-mobile" style={{ padding: '4px 11px', fontSize: 12 }} onClick={sair}>Sair</button>
        </header>

        <main className="corpo">
          {erro && (
            <div className="alert" style={{ borderLeftColor: 'var(--critical)', marginBottom: 16 }}>
              <span>!</span><div><b>Falha ao carregar.</b> {erro}</div>
            </div>
          )}

          <section className="filtros">
            <span className="filtros-rotulo">Filtros:</span>

            <select className="pill" value={fonte} onChange={(e) => trocarFonte(e.target.value as Fonte)} aria-label="Fonte dos numeros">
              <option value="planilha">Fonte: Atendimento (planilha)</option>
              <option value="chatwoot">Fonte: Atendimento (Chatwoot)</option>
              <option value="online">Fonte: Venda online (Omnibees)</option>
              <option value="tudo">Fonte: Tudo junto</option>
            </select>

            <select
              className="pill"
              aria-label="Periodo"
              value={intervalo ? 'custom' : String(dias)}
              onChange={(e) => {
                if (e.target.value === 'custom') return
                setCalendario(false)
                setDias(Number(e.target.value))
              }}
            >
              {PERIODOS.map((p) => (
                <option key={p.d} value={p.d}>{`Periodo: ${p.r}`}</option>
              ))}
              {/* So existe enquanto um intervalo esta no ar: a pilula tem de
                  dizer o recorte de verdade, nao "90 dias" por inercia. */}
              {intervalo && (
                <option value="custom">{`Periodo: ${curta(intervalo.de)} a ${curta(intervalo.ate)}`}</option>
              )}
            </select>

            {/*
              O recorte por origem so existe onde todo o faturamento tem
              origem. A venda online nao tem: ninguem atendeu. Em "tudo junto",
              filtrar por RelayOn somaria a venda online INTEIRA a uma fatia do
              atendimento e o total sairia errado — entao o filtro sai de cena
              nas duas fontes mensais. Para abrir o atendimento por origem,
              basta trocar a fonte para Atendimento.
            */}
            {(fonte === 'planilha' || fonte === 'chatwoot') && (
            <select className="pill" value={recorte} onChange={(e) => setRecorte(e.target.value)} aria-label={porOrigem ? 'Origem' : 'Canal'}>
              <option value="">{porOrigem ? 'Origem: todas' : 'Canal: todos'}</option>
              {dados?.opcoes.canais.map((c) => (
                <option key={c.id} value={porOrigem ? c.name : String(c.id)}>
                  {`${porOrigem ? 'Origem' : 'Canal'}: ${c.name}`}
                </option>
              ))}
            </select>
            )}

            <button className="pill vazada" data-on={calendario} onClick={alternarCalendario} title="Escolher as datas de inicio e fim">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icone nome="funil" tamanho={14} /> Datas
              </span>
            </button>

            <button className="pill icone" onClick={() => void buscar()} title="Atualizar agora" aria-label="Atualizar agora">
              <Icone nome="recarregar" tamanho={15} />
            </button>

            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>por {r?.dataCampo}</span>

            {/* O recorte mensal nao e o que a pessoa escolheu: e o que da para
                medir. Dizer isso aqui evita ler "7 dias" e ver o mes inteiro. */}
            {mensal && recorteMensal && (
              <span
                className="chip"
                data-aviso={!!recuou}
                style={{ padding: '3px 10px', fontSize: 11.5 }}
                title={recuou
                  ? `Voce pediu ${faixaMes(recuou)}, que a Omnibees ainda nao fechou. Para a tela nao ficar so com zeros, ela esta mostrando o ultimo mes publicado.`
                  : 'A venda online so existe fechada por mes. O recorte cresce ate as bordas dos meses que a sua janela encosta, nos dois lados da conta, para nao comparar mes inteiro com meio mes.'}
              >
                recorte: {recorteMensal}{recuou && ' · ultimo fechado'}
              </span>
            )}
          </section>

          {calendario && (
            <section
              style={{
                display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 16,
                padding: '12px 14px', border: '1px solid var(--ring)', borderRadius: 10, background: 'var(--surface)',
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>De</span>
              <input className="ctl" type="date" max={hoje} value={de} onChange={(e) => setDe(e.target.value)} />
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>ate</span>
              <input className="ctl" type="date" max={hoje} value={ate} onChange={(e) => setAte(e.target.value)} />

              <span style={{ width: 1, height: 22, background: 'var(--ring)', margin: '0 4px' }} />

              {ATALHOS.map((a) => (
                <button
                  key={a.r}
                  className="chip"
                  style={{ padding: '4px 11px', fontSize: 12 }}
                  onClick={() => { const [i, f] = a.calc(); setDe(i); setAte(f) }}
                >
                  {a.r}
                </button>
              ))}

              <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-muted)' }}>
                {intervalo
                  ? `${diasNoIntervalo(intervalo)} dia(s) no recorte`
                  : 'escolha as duas datas'}
              </span>
            </section>
          )}

          {/*
            Os avisos ficam em um so, aberto sob demanda.
            Cinco tarjas empilhadas tomavam a primeira tela inteira e
            empurravam TODO numero para baixo da dobra: quem abria o painel
            lia um muro de texto antes do faturamento. O aviso continua
            inteiro - nenhum sumiu, nenhum foi encurtado -, mas parado em uma
            linha ate alguem querer ler.
          */}
          {alertas.length > 0 && (
            <section style={{ marginBottom: 16 }}>
              {alertas.length === 1 ? (
                <div className="alert"><span>!</span><div>{alertas[0]}</div></div>
              ) : (
                <div className="alert" style={{ display: 'block' }}>
                  <button
                    type="button"
                    onClick={() => setVerAvisos((v) => !v)}
                    aria-expanded={verAvisos}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                      background: 'none', border: 0, padding: 0, cursor: 'pointer',
                      font: 'inherit', color: 'inherit', textAlign: 'left',
                    }}
                  >
                    <span style={{ flex: '0 0 auto' }}>!</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b>{alertas.length} avisos</b> sobre como ler estes numeros
                      {!verAvisos && (
                        <span className="muted" style={{
                          display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {alertas[0]}
                        </span>
                      )}
                    </span>
                    <span className="muted" style={{ flex: '0 0 auto', fontSize: 11.5 }}>
                      {verAvisos ? 'esconder' : 'ver todos'}
                    </span>
                  </button>
                  {verAvisos && (
                    <ul style={{ margin: '10px 0 0', paddingLeft: 18, display: 'grid', gap: 7 }}>
                      {alertas.map((a) => <li key={a}>{a}</li>)}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )}

          <section id="visao" className="kpi8">
            {cartoes.map((c) => (
              <div key={c.rotulo} className="kpi-card">
                <span className="kpi-icon" style={{ background: c.cor }}><Icone nome={c.icone} tamanho={27} traco={1.8} /></span>
                <span style={{ minWidth: 0 }}>
                  <span className="kpi-num" style={{ display: 'block' }}>{c.valor}</span>
                  <span className="kpi-cap" style={{ display: 'block' }}>{c.rotulo}</span>
                  <span className="kpi-nota" style={{ display: 'block' }} title={c.nota}>{c.nota}</span>
                </span>
                <span className="kpi-ajuda" title={c.ajuda}>?</span>
              </div>
            ))}
            {!cartoes.length && <div className="kpi-card"><span className="kpi-cap">Carregando…</span></div>}
          </section>

          {/* A venda online nao tem dia: a Omnibees publica o mes fechado.
              Entao esta secao some na fonte so-online em vez de desenhar uma
              linha reta no zero. Em "tudo junto" ela fica, dizendo em voz alta
              que cobre so o atendimento. */}
          {temAtendimento && (
          <section id="tempo" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 13, marginBottom: 16 }} className="grid-2">
            <div className="card">
              {/*
                Em "tudo junto" o grafico de cima e MENSAL, nao diario.
                O diario so sabe desenhar o atendimento — a venda online vem
                fechada por mes — e deixar o maior grafico da pagina de fora
                de quase metade do faturamento e pior que trocar a escala.
                A barra inteira e o total do mes; o pedaco colorido e o online.
              */}
              <div className="card-head">
                <h2 className="card-title">{tudo ? 'Faturamento por mes' : 'Faturamento por dia'}</h2>
                <p className="card-sub">
                  {tudo
                    ? 'barra inteira = total do mes · pedaco em verde-agua = venda online'
                    : `por ${r?.dataCampo ?? 'dia'} · faixa cinza = fim de semana`}
                </p>
              </div>
              {tudo ? (
                <BarList
                  larguraRotulo={74}
                  formatar={brl}
                  cor="var(--i-vendas)"
                  corParte="var(--i-reserva)"
                  vazio="Sem faturamento no recorte."
                  itens={meses.map((m) => ({
                    chave: m.mes,
                    rotulo: mesCurto(m.mes),
                    valor: m.total,
                    parte: m.online,
                    detalhe: m.online ? pct(m.total ? m.online / m.total : 0) : 'sem online',
                    dica: (
                      <>
                        <div><b>{mesCurto(m.mes)}</b> · {brl2(m.total)} no total</div>
                        <div>{brl2(m.faturamento)} atendimento · {num(m.vendas)} venda(s)</div>
                        <div>
                          {m.online
                            ? `${brl2(m.online)} venda online`
                            : 'venda online ainda nao publicada neste mes'}
                        </div>
                        {m.online > 0 && (
                          <div className="muted">{pct(m.online / m.total)} do mes entrou pelo site</div>
                        )}
                      </>
                    ),
                  }))}
                />
              ) : (
                <TimeSeries dados={serieFaturamento} id="fat" rotulo="Faturamento por dia" />
              )}
            </div>

            <div className="card">
              <div className="card-head">
                <h2 className="card-title">{tudo ? 'Faturamento por origem' : (r?.dimensao ?? 'Faturamento por canal')}</h2>
                <p className="card-sub">
                  {tudo
                    ? 'quem fechou a venda: as duas equipes de atendimento e o proprio site'
                    : (r?.dimensaoSub ?? '')}
                </p>
              </div>
              {/*
                A venda online E uma origem — e a maior delas em varios meses.
                Deixar so RelayOn e Rede dos Sonhos aqui respondia "de onde vem
                o atendimento", quando a pergunta da fonte combinada e "de onde
                vem o faturamento da rede".
              */}
              <BarList
                larguraRotulo={132}
                formatar={brl}
                itens={tudo
                  ? [
                      // Em "tudo junto" todas as origens passam a medir na
                      // MESMA unidade: participacao no faturamento. A contagem
                      // de vendas nao existe para o site, e misturar "3.342v"
                      // com "44,8%" na mesma lista nao deixa comparar nada.
                      ...dimItens(dados?.canais).map((i) => ({
                        ...i,
                        detalhe: faturamentoTotal ? pct(i.valor / faturamentoTotal) : undefined,
                      })),
                      {
                        chave: 'venda-online',
                        rotulo: 'Venda online (site)',
                        valor: onlineTotal,
                        detalhe: faturamentoTotal ? pct(onlineTotal / faturamentoTotal) : undefined,
                        dica: (
                          <>
                            <div><b>Venda online (site)</b></div>
                            <div>{brl2(onlineTotal)}</div>
                            <div className="muted">reserva fechada pela Omnibees, sem atendente</div>
                          </>
                        ),
                      },
                    ].sort((a, b) => b.valor - a.valor)
                  : dimItens(dados?.canais)}
              />
            </div>
          </section>
          )}

          {/* ================= venda online ================= */}
          {mensal && (
          <section id="online" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 13, marginBottom: 16 }} className="grid-2">
            <div className="card">
              <div className="card-head">
                <h2 className="card-title">{tudo ? 'Faturamento por dia' : 'Venda online por mes'}</h2>
                <p className="card-sub">
                  {tudo
                    ? 'so o atendimento — a venda online vem fechada por mes, nao por dia · faixa cinza = fim de semana'
                    : 'reserva fechada no site, pelo mes de competencia'}
                </p>
              </div>
              {tudo ? <TimeSeries dados={serieFaturamento} id="fat" rotulo="Faturamento por dia" /> : (
              <BarList
                larguraRotulo={74}
                cor="var(--i-reserva)"
                formatar={brl}
                vazio="Nenhum mes do recorte tem faturamento online publicado. A Omnibees so publica o mes depois de fechado."
                itens={mesesComOnline.map((m) => ({
                  chave: m.mes,
                  rotulo: mesCurto(m.mes),
                  valor: m.online,
                  // So faz sentido quando existe a outra perna para comparar:
                  // na fonte so-online o online E o total, e todo mes marcaria
                  // 100%.
                  detalhe: tudo && m.total ? pct(m.online / m.total) : undefined,
                  dica: (
                    <>
                      <div><b>{mesCurto(m.mes)}</b> · {brl2(m.online)} online</div>
                      {!soOnline && <div>{brl2(m.faturamento)} no atendimento · {brl2(m.total)} no total</div>}
                      {!soOnline && m.total > 0 && (
                        <div className="muted">{pct(m.online / m.total)} do mes entrou pelo site</div>
                      )}
                    </>
                  ),
                }))}
              />
              )}
            </div>

            <div className="card">
              <div className="card-head">
                <h2 className="card-title">Venda online por hotel</h2>
                <p className="card-sub">soma do recorte · a Omnibees nao informa quantas reservas foram</p>
              </div>
              <BarList
                larguraRotulo={132}
                cor="var(--i-reserva)"
                formatar={brl}
                vazio="Sem venda online no recorte."
                itens={(dados?.onlineHoteis ?? []).map((h) => ({
                  chave: h.nome,
                  rotulo: h.nome,
                  valor: h.faturamento,
                  // Sem contagem de reserva, o detalhe util e a participacao.
                  detalhe: onlineTotal ? pct(h.faturamento / onlineTotal) : undefined,
                  dica: (
                    <>
                      <div><b>{h.nome}</b></div>
                      <div>{brl2(h.faturamento)}</div>
                      <div className="muted">{onlineTotal ? pct(h.faturamento / onlineTotal) : '—'} da venda online do recorte</div>
                    </>
                  ),
                }))}
              />
            </div>
          </section>
          )}

          {/* Lead e conversao sao do funil de atendimento. Quem reserva
              direto no site nunca abre conversa, entao nao existe lead da
              venda online para cruzar. */}
          {temAtendimento && (
          <section id="leads" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 13, marginBottom: 16 }} className="grid-2">
            <div className="card">
              <div className="card-head">
                <h2 className="card-title">Leads por dia</h2>
                <p className="card-sub">
                  pessoas distintas que abriram conversa, pelo dia em que chegaram
                  {fonte === 'planilha' && ' · nao segue o filtro de origem, que e da planilha'}
                </p>
              </div>
              <TimeSeries dados={serieLeads} id="leads" rotulo="Leads por dia" cor="var(--i-conversa)" formatarEixo={num} />
            </div>

            <div className="card">
              <div className="card-head">
                <h2 className="card-title">Conversao por mes</h2>
                <p className="card-sub">vendas do mes sobre leads do mes</p>
              </div>
              <BarList
                larguraRotulo={74}
                cor="var(--i-media)"
                formatar={pct}
                vazio="Nenhum mes do periodo tem conversa para as vendas - sem denominador nao ha taxa."
                itens={mesesBons.map((m) => ({
                  chave: m.mes,
                  rotulo: mesCurto(m.mes),
                  valor: m.conversao,
                  detalhe: `${num(m.vendas)}/${num(m.leads)}`,
                  dica: (
                    <>
                      <div><b>{mesCurto(m.mes)}</b> · {pct(m.conversao)}</div>
                      <div>{num(m.leads)} lead(s) · {num(m.vendas)} venda(s)</div>
                      <div className="muted">{brl(m.faturamento)}</div>
                    </>
                  ),
                }))}
              />
            </div>
          </section>
          )}

          {!mensal && (
          <section id="mes" className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <h2 className="card-title">Demanda e conversao por mes</h2>
              <p className="card-sub">
                leads do Chatwoot cruzados com as vendas da planilha · &ldquo;cobertura&rdquo; e quanto das
                vendas do mes tem a conversa no banco; abaixo de 90% a taxa nao e calculavel ·
                o primeiro e o ultimo mes podem estar cortados pelo periodo escolhido
              </p>
            </div>
            <div className="scroll-x">
              <table className="dt">
                <thead>
                  <tr>
                    <th>Mes</th>
                    <th className="num">Leads</th>
                    <th className="num">Vendas</th>
                    <th className="num">Conversao</th>
                    <th className="num">Faturamento</th>
                    <th className="num">Ticket medio</th>
                    <th className="num">Faturamento por lead</th>
                    <th className="num">Cobertura</th>
                  </tr>
                </thead>
                <tbody>
                  {meses.map((m) => (
                    <tr key={m.mes}>
                      <td style={{ whiteSpace: 'nowrap' }}>{mesCurto(m.mes)}</td>
                      <td className="num">{num(m.leads)}</td>
                      <td className="num">{num(m.vendas)}</td>
                      <td className="num" style={{ color: m.medivel ? undefined : 'var(--ink-muted)' }}>
                        {m.medivel
                          ? pct(m.conversao)
                          : <span title="Parte das vendas deste mes nao tem conversa no Chatwoot, entao faltam leads no denominador e a conta daria um numero inflado.">sem base</span>}
                      </td>
                      <td className="num">{brl(m.faturamento)}</td>
                      <td className="num">{m.vendas ? brl(m.faturamento / m.vendas) : '-'}</td>
                      {/* Quanto vale cada pessoa que chega: e o numero que diz
                          se vale a pena pagar mais caro por mais demanda. */}
                      <td className="num">{m.medivel ? brl(m.faturamento / m.leads) : '-'}</td>
                      <td className="num" style={{ color: m.medivel ? 'var(--good-text)' : 'var(--critical)' }}>
                        {pct(m.cobertura)}
                      </td>
                    </tr>
                  ))}
                  {!meses.length && (
                    <tr><td colSpan={8} style={{ color: 'var(--ink-muted)' }}>Sem dados no periodo.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {/* ===== tudo junto: as duas pernas lado a lado, mes a mes ===== */}
          {tudo && (
          <section id="mes" className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <h2 className="card-title">Atendimento x venda online, mes a mes</h2>
              <p className="card-sub">
                as duas fontes somam sem se sobrepor · a conversao olha so o atendimento, porque
                a venda online nao tem lead nem atendente · &ldquo;cobertura&rdquo; e quanto das vendas
                de atendimento do mes tem a conversa no banco
              </p>
            </div>
            <div className="scroll-x">
              <table className="dt">
                <thead>
                  <tr>
                    <th>Mes</th>
                    <th className="num">Atendimento</th>
                    <th className="num">Venda online</th>
                    <th className="num">Total</th>
                    <th className="num">% online</th>
                    <th className="num">Leads</th>
                    <th className="num">Conversao</th>
                    <th className="num">Cobertura</th>
                  </tr>
                </thead>
                <tbody>
                  {meses.map((m) => (
                    <tr key={m.mes}>
                      <td style={{ whiteSpace: 'nowrap' }}>{mesCurto(m.mes)}</td>
                      <td className="num">{brl(m.faturamento)}</td>
                      <td className="num" style={{ color: m.online ? undefined : 'var(--ink-muted)' }}>
                        {m.online
                          ? brl(m.online)
                          : <span title="A Omnibees ainda nao publicou este mes. Costuma sair depois do mes fechado.">nao publicado</span>}
                      </td>
                      <td className="num"><b>{brl(m.total)}</b></td>
                      <td className="num">{m.total ? pct(m.online / m.total) : '-'}</td>
                      <td className="num">{num(m.leads)}</td>
                      <td className="num" style={{ color: m.medivel ? undefined : 'var(--ink-muted)' }}>
                        {m.medivel
                          ? pct(m.conversao)
                          : <span title="Parte das vendas de atendimento deste mes nao tem conversa no Chatwoot, entao faltam leads no denominador.">sem base</span>}
                      </td>
                      <td className="num" style={{ color: m.medivel ? 'var(--good-text)' : 'var(--critical)' }}>
                        {pct(m.cobertura)}
                      </td>
                    </tr>
                  ))}
                  {!meses.length && (
                    <tr><td colSpan={8} style={{ color: 'var(--ink-muted)' }}>Sem dados no recorte.</td></tr>
                  )}
                </tbody>
                {meses.length > 0 && (
                  <tfoot>
                    <tr>
                      <th>Total</th>
                      <th className="num">{brl(atendimentoTotal)}</th>
                      <th className="num">{brl(onlineTotal)}</th>
                      <th className="num">{brl(faturamentoTotal)}</th>
                      <th className="num">{faturamentoTotal ? pct(onlineTotal / faturamentoTotal) : '-'}</th>
                      <th className="num">{num(k?.leads ?? 0)}</th>
                      <th className="num">{conversaoConfiavel ? pct(k?.taxaConversao ?? 0) : '—'}</th>
                      <th />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
          )}

          {/* ===== so online: a matriz como a planilha publica ===== */}
          {soOnline && (
          <section id="mes" className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <h2 className="card-title">Venda online por mes e hotel</h2>
              <p className="card-sub">
                celula vazia = hotel sem operacao naquele mes, que nao e o mesmo que zero ·
                o Portal entrou em outubro de 2025
              </p>
            </div>
            <div className="scroll-x">
              <table className="dt">
                <thead>
                  <tr>
                    <th>Mes</th>
                    {hoteisOnline.map((h) => <th key={h} className="num">{h}</th>)}
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {meses.map((m) => (
                    <tr key={m.mes}>
                      <td style={{ whiteSpace: 'nowrap' }}>{mesCurto(m.mes)}</td>
                      {hoteisOnline.map((h) => {
                        const v = matrizOnline.get(m.mes)?.get(h)
                        return (
                          <td key={h} className="num" style={{ color: v === undefined ? 'var(--ink-muted)' : undefined }}>
                            {v === undefined ? '-' : brl(v)}
                          </td>
                        )
                      })}
                      <td className="num">
                        {matrizOnline.has(m.mes)
                          ? <b>{brl(m.online)}</b>
                          : <span style={{ color: 'var(--ink-muted)' }} title="A Omnibees ainda nao publicou este mes.">nao publicado</span>}
                      </td>
                    </tr>
                  ))}
                  {!meses.length && (
                    <tr><td colSpan={hoteisOnline.length + 2} style={{ color: 'var(--ink-muted)' }}>Sem venda online no recorte.</td></tr>
                  )}
                </tbody>
                {meses.length > 0 && (
                  <tfoot>
                    <tr>
                      <th>Total</th>
                      {hoteisOnline.map((h) => (
                        <th key={h} className="num">
                          {brl(dados?.onlineHoteis.find((x) => x.nome === h)?.faturamento ?? 0)}
                        </th>
                      ))}
                      <th className="num">{brl(onlineTotal)}</th>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
          )}

          {/* A venda online nao tem atendente, entao nao existe ranking dela.
              Em "tudo junto" o ranking continua, cobrindo so o atendimento. */}
          {temAtendimento && (
          <section id="ranking" className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <h2 className="card-title">Ranking de atendentes</h2>
              <p className="card-sub">
                por faturamento · &ldquo;Sem atendente&rdquo; mede o que escapa da atribuicao
                {tudo && ` · so o atendimento, ${brl(onlineTotal)} de venda online ficam fora deste ranking`}
              </p>
            </div>

            <BarList
              larguraRotulo={170}
              formatar={brl}
              itens={(dados?.atendentes ?? []).slice(0, 14).map((a) => ({
                chave: a.nome,
                // O nome vai limpo: a marca de "sem usuario no Chatwoot" fica na
                // dica e na tabela. Antes vinha "(saiu)" grudado no rotulo e, com
                // os nomes partidos da planilha, acusava gente que nunca saiu.
                rotulo: a.nome,
                valor: a.faturamento,
                detalhe: pct(a.participacao),
                dica: (
                  <>
                    <div><b>{a.nome}</b>{a.equipe && <span className="muted"> · {a.equipe}</span>}</div>
                    <div>{brl2(a.faturamento)} · {num(a.vendas)} vendas</div>
                    <div className="muted">ticket {brl(a.ticketMedio)}</div>
                    {a.saiu && <div className="muted">sem usuario no Chatwoot</div>}
                    {a.daPlanilha && <div className="muted">atribuicao vinda da planilha</div>}
                  </>
                ),
              }))}
            />

            <div className="scroll-x" style={{ marginTop: 20 }}>
              <table className="dt">
                <thead>
                  <tr>
                    <th>Atendente</th>
                    {porOrigem && <th>Origem</th>}
                    <th className="num">Faturamento</th>
                    <th className="num">Vendas</th>
                    <th className="num">Ticket medio</th>
                    <th className="num">Conversas</th>
                    <th className="num">Participacao</th>
                  </tr>
                </thead>
                <tbody>
                  {(dados?.atendentes ?? []).map((a, i) => (
                    <tr key={a.nome}>
                      <td style={{ color: a.nome === 'Sem atendente' ? 'var(--ink-muted)' : undefined }}>
                        {a.nome !== 'Sem atendente' && (
                          <span className="posicao" data-topo={i < 3}>{i + 1}</span>
                        )}
                        {a.nome}
                        {a.saiu && (
                          <span
                            title="Vendeu, mas nao tem usuario na lista de atendentes do Chatwoot: ou saiu da empresa, ou e uma conta que nunca existiu la (treinamento, por exemplo)."
                            style={{ color: 'var(--ink-muted)', fontSize: 11, marginLeft: 6 }}
                          >
                            fora do Chatwoot
                          </span>
                        )}
                      </td>
                      {porOrigem && <td style={{ color: 'var(--ink-2)' }}>{a.equipe ?? '-'}</td>}
                      <td className="num">{brl2(a.faturamento)}</td>
                      <td className="num">{num(a.vendas)}</td>
                      <td className="num">{brl(a.ticketMedio)}</td>
                      <td className="num">{num(a.conversas)}</td>
                      <td className="num">{pct(a.participacao)}</td>
                    </tr>
                  ))}
                  {!dados?.atendentes.length && (
                    <tr><td colSpan={porOrigem ? 7 : 6} style={{ color: 'var(--ink-muted)' }}>Sem dados no periodo.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}

          {!!dados?.hoteis.length && (
            <section className="card" style={{ marginBottom: 16 }}>
              <div className="card-head">
                <h2 className="card-title">{r?.secundaria}</h2>
                <p className="card-sub">{r?.secundariaSub}</p>
              </div>
              <BarList larguraRotulo={170} cor="var(--series-3)" formatar={brl} itens={dimItens(dados.hoteis)} />
            </section>
          )}

          {/* Nao existe "ultima venda online": a Omnibees entrega o mes
              somado, nao a reserva. */}
          {temAtendimento && (
          <section id="vendas" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.55fr)', gap: 13, marginBottom: 16 }} className="grid-2">
            <div className="card">
              <div className="card-head">
                <h2 className="card-title">{r?.perfis ?? 'Perfis'}</h2>
                <p className="card-sub">{r?.perfisSub ?? ''}</p>
              </div>
              <BarList
                larguraRotulo={168}
                cor="var(--series-2)"
                formatar={num}
                vazio="Nada preenchido no periodo."
                itens={(dados?.motivos ?? []).map((m) => ({ chave: m.motivo, rotulo: m.motivo, valor: m.total }))}
              />
            </div>

            <div className="card">
              <div className="card-head">
                <h2 className="card-title">Ultimas vendas</h2>
                <p className="card-sub">mais recentes primeiro</p>
              </div>
              <div className="scroll-x" style={{ maxHeight: 380, overflowY: 'auto' }}>
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Quando</th><th>Cliente</th><th>Atendente</th>
                      <th>{porOrigem ? 'Origem' : 'Canal'}</th>
                      <th className="num">Valor</th><th>Reserva</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(dados?.vendas ?? []).map((v, i) => (
                      <tr key={`${v.id}-${i}`}>
                        <td style={{ color: 'var(--ink-muted)', whiteSpace: 'nowrap' }}>{fmtQuando(v.quando)}</td>
                        <td>{v.contato ?? '-'}</td>
                        <td>{v.atendente ?? <span style={{ color: 'var(--ink-muted)' }}>sem atendente</span>}</td>
                        <td style={{ color: 'var(--ink-2)' }}>{v.canal ?? '-'}</td>
                        <td className="num">{brl2(v.valor)}</td>
                        <td style={{ color: 'var(--ink-2)' }}>{v.reserva ?? '-'}</td>
                      </tr>
                    ))}
                    {!dados?.vendas.length && (
                      <tr><td colSpan={6} style={{ color: 'var(--ink-muted)' }}>Sem vendas no periodo.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
          )}

          {!!dados?.revisar.length && (
            <section id="revisar" className="card">
              <div className="card-head">
                <h2 className="card-title">A revisar</h2>
                <p className="card-sub">fora dos totais por valor atipico ou zerado · corrija na planilha e o painel se ajusta</p>
              </div>
              <div className="scroll-x">
                <table className="dt">
                  <thead>
                    <tr><th>Data</th><th>Cliente</th><th>Atendente</th><th className="num">Valor</th><th>Conversa</th></tr>
                  </thead>
                  <tbody>
                    {dados.revisar.map((v) => (
                      <tr key={v.id}>
                        <td style={{ color: 'var(--ink-muted)' }}>{v.data_venda ?? '-'}</td>
                        <td>{v.cliente ?? '-'}</td>
                        <td>{v.atendente ?? <span style={{ color: 'var(--ink-muted)' }}>sem atendente</span>}</td>
                        <td className="num" style={{ color: 'var(--critical)' }}>{brl2(v.valor)}</td>
                        <td>
                          {v.url && /^https:\/\//i.test(v.url)
                            ? <a href={v.url} target="_blank" rel="noreferrer" style={{ color: 'var(--series-1)' }}>abrir</a>
                            : <span style={{ color: 'var(--ink-muted)' }}>sem link</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  )
}

function diasNoIntervalo(i: { de: string; ate: string }): number {
  const ms = Date.parse(`${i.ate}T00:00:00Z`) - Date.parse(`${i.de}T00:00:00Z`)
  return Math.round(ms / 86400000) + 1
}

function dimItens(lista: Dimensao[] | undefined) {
  return (lista ?? []).slice(0, 12).map((c) => ({
    chave: `${c.id}-${c.nome}`,
    rotulo: c.nome,
    valor: c.faturamento,
    detalhe: `${num(c.vendas)}v`,
    dica: (
      <>
        <div><b>{c.nome}</b></div>
        <div>{brl2(c.faturamento)} · {num(c.vendas)} vendas</div>
        <div className="muted">ticket {brl(c.ticketMedio)}</div>
      </>
    ),
  }))
}

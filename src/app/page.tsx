'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BarList } from '@/components/BarList'
import { TimeSeries } from '@/components/TimeSeries'
import { Icone, type NomeIcone } from '@/components/Icone'
import { brl, brl2, hora as fmtHora, num, pct, quando as fmtQuando } from '@/lib/format'

type Fonte = 'planilha' | 'chatwoot'

interface Dimensao {
  id: number | null; nome: string; faturamento: number; vendas: number
  conversas: number; ticketMedio: number
}

interface Resposta {
  fonte: Fonte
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
    if (recorte) p.set(fonte === 'planilha' ? 'equipes' : 'canais', recorte)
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
    const dentro = (m: string) => m >= ini.slice(0, 7) && m <= fim.slice(0, 7)

    const chaves = new Set([...venda.keys(), ...(dados?.leadsMes ?? []).map((m) => m.mes)])
    return [...chaves].filter(dentro).sort().map((mes) => {
      const v = venda.get(mes) ?? { vendas: 0, faturamento: 0 }
      const l = dados?.leadsMes.find((m) => m.mes === mes)
      const cob = dados?.cobertura.find((c) => c.mes === mes)
      const leads = l?.leads ?? 0
      // Sem cobertura informada (aba Chatwoot) a venda E a conversa, entao
      // vale 1. Com cobertura, e a fracao das vendas que tem conversa.
      const cobertura = cob ? (cob.vendas ? cob.comConversa / cob.vendas : 0) : 1
      return {
        mes,
        leads,
        vendas: v.vendas,
        faturamento: v.faturamento,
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

  /** Os oito indicadores do topo, na ordem em que a diretoria le. */
  const cartoes: Cartao[] = !k ? [] : planilha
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
        <a href="#visao" title="Visao geral"><Icone nome="casa" tamanho={19} /></a>
        <a href="#tempo" title="Faturamento por dia"><Icone nome="grafico" tamanho={19} /></a>
        <a href="#leads" title="Leads e conversao"><Icone nome="conversa" tamanho={19} /></a>
        <a href="#ranking" title="Ranking de atendentes"><Icone nome="trofeu" tamanho={19} /></a>
        <a href="#vendas" title="Ultimas vendas"><Icone nome="lista" tamanho={19} /></a>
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
            {dados ? `${num(dados.banco.total)} ${planilha ? 'vendas na base' : 'conversas na base'}` : ''}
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
              <option value="planilha">Fonte: Planilha</option>
              <option value="chatwoot">Fonte: Chatwoot</option>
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

            <select className="pill" value={recorte} onChange={(e) => setRecorte(e.target.value)} aria-label={planilha ? 'Origem' : 'Canal'}>
              <option value="">{planilha ? 'Origem: todas' : 'Canal: todos'}</option>
              {dados?.opcoes.canais.map((c) => (
                <option key={c.id} value={planilha ? c.name : String(c.id)}>
                  {`${planilha ? 'Origem' : 'Canal'}: ${c.name}`}
                </option>
              ))}
            </select>

            <button className="pill vazada" data-on={calendario} onClick={alternarCalendario} title="Escolher as datas de inicio e fim">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icone nome="funil" tamanho={14} /> Datas
              </span>
            </button>

            <button className="pill icone" onClick={() => void buscar()} title="Atualizar agora" aria-label="Atualizar agora">
              <Icone nome="recarregar" tamanho={15} />
            </button>

            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>por {r?.dataCampo}</span>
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

          {alertas.length > 0 && (
            <section style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
              {alertas.map((a) => <div key={a} className="alert"><span>!</span><div>{a}</div></div>)}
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

          <section id="tempo" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 13, marginBottom: 16 }} className="grid-2">
            <div className="card">
              <div className="card-head">
                <h2 className="card-title">Faturamento por dia</h2>
                <p className="card-sub">por {r?.dataCampo ?? 'dia'} · faixa cinza = fim de semana</p>
              </div>
              <TimeSeries dados={serieFaturamento} id="fat" rotulo="Faturamento por dia" />
            </div>

            <div className="card">
              <div className="card-head">
                <h2 className="card-title">{r?.dimensao ?? 'Faturamento por canal'}</h2>
                <p className="card-sub">{r?.dimensaoSub ?? ''}</p>
              </div>
              <BarList larguraRotulo={132} formatar={brl} itens={dimItens(dados?.canais)} />
            </div>
          </section>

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

          <section id="ranking" className="card" style={{ marginBottom: 16 }}>
            <div className="card-head">
              <h2 className="card-title">Ranking de atendentes</h2>
              <p className="card-sub">por faturamento · &ldquo;Sem atendente&rdquo; mede o que escapa da atribuicao</p>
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
                    {planilha && <th>Origem</th>}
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
                      {planilha && <td style={{ color: 'var(--ink-2)' }}>{a.equipe ?? '-'}</td>}
                      <td className="num">{brl2(a.faturamento)}</td>
                      <td className="num">{num(a.vendas)}</td>
                      <td className="num">{brl(a.ticketMedio)}</td>
                      <td className="num">{num(a.conversas)}</td>
                      <td className="num">{pct(a.participacao)}</td>
                    </tr>
                  ))}
                  {!dados?.atendentes.length && (
                    <tr><td colSpan={planilha ? 7 : 6} style={{ color: 'var(--ink-muted)' }}>Sem dados no periodo.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {!!dados?.hoteis.length && (
            <section className="card" style={{ marginBottom: 16 }}>
              <div className="card-head">
                <h2 className="card-title">{r?.secundaria}</h2>
                <p className="card-sub">{r?.secundariaSub}</p>
              </div>
              <BarList larguraRotulo={170} cor="var(--series-3)" formatar={brl} itens={dimItens(dados.hoteis)} />
            </section>
          )}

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
                      <th>{planilha ? 'Equipe' : 'Canal'}</th>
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

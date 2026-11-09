'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BarList } from '@/components/BarList'
import { TimeSeries } from '@/components/TimeSeries'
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

  const k = dados?.kpis
  const r = dados?.rotulos
  const planilha = dados?.fonte === 'planilha'

  const alertas: string[] = []
  // Mes com a coluna Atendente vazia vem primeiro: enquanto isso nao for
  // corrigido na planilha, o ranking daquele mes nao tem como existir.
  if (dados?.lacunas.length) {
    alertas.push(
      `O ranking de atendente nao cobre o periodo todo. ${dados.lacunas.join('; ')}. Preencher a coluna Atendente na planilha resolve.`,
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
    <main style={{ maxWidth: 1320, margin: '0 auto', padding: '28px 24px 64px' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, marginBottom: 20 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 11 }}>
          {/* Simbolo extraido do logotipo oficial; o fundo e transparente,
              entao ele assenta igual no tema claro e no escuro. */}
          <img
            src="/logo-rds.png"
            alt="Hoteis Fazenda Rede dos Sonhos"
            width={54}
            height={38}
            style={{ display: 'block', height: 38, width: 'auto' }}
          />
          <span style={{ width: 1, height: 28, background: 'var(--ring)' }} />
          <h1 style={{ fontSize: 21, fontWeight: 650, letterSpacing: '-0.02em', margin: 0 }}>
            {TITULO}
          </h1>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--ink-muted)' }}>
          <span className="live-dot" data-off={!aoVivo} />
          {aoVivo ? `atualiza a cada ${Math.round(POLL_SEG / 60)} min` : 'reconectando'}
          {dados && <> · {fmtHora(dados.geradoEm)}</>}
          {r && <> · fonte: {r.origem}</>}
          {atualizando && ' · sincronizando'}
        </span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 12, fontSize: 12, color: 'var(--ink-muted)' }}>
          <span>
            {dados ? `${num(dados.banco.total)} ${planilha ? 'vendas na base' : 'conversas na base'}` : ''}
            {dados?.banco.periodo?.[0] && ` · ${dados.banco.periodo[0]} a ${dados.banco.periodo[1]}`}
          </span>
          <button
            className="chip"
            style={{ padding: '4px 11px', fontSize: 12 }}
            onClick={async () => {
              await fetch('/api/logout', { method: 'POST' })
              window.location.href = '/login'
            }}
          >
            Sair
          </button>
        </span>
      </header>

      {erro && (
        <div className="alert" style={{ borderLeftColor: 'var(--critical)', marginBottom: 18 }}>
          <span>!</span><div><b>Falha ao carregar.</b> {erro}</div>
        </div>
      )}

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 18 }}>
        <button className="chip" data-on={fonte === 'planilha'} onClick={() => trocarFonte('planilha')}>Planilha</button>
        <button className="chip" data-on={fonte === 'chatwoot'} onClick={() => trocarFonte('chatwoot')}>Chatwoot</button>

        <span style={{ width: 1, height: 22, background: 'var(--ring)', margin: '0 4px' }} />

        {PERIODOS.map((p) => (
          <button
            key={p.d}
            className="chip"
            data-on={!intervalo && dias === p.d}
            onClick={() => { setCalendario(false); setDias(p.d) }}
          >
            {p.r}
          </button>
        ))}

        <button
          className="chip"
          data-on={!!intervalo}
          onClick={alternarCalendario}
          title="Escolher as datas de inicio e fim no calendario"
        >
          Escolher datas
        </button>

        <span style={{ width: 1, height: 22, background: 'var(--ring)', margin: '0 4px' }} />

        <select className="ctl" value={recorte} onChange={(e) => setRecorte(e.target.value)}>
          <option value="">{planilha ? 'Todas as origens' : 'Todos os canais'}</option>
          {dados?.opcoes.canais.map((c) => (
            <option key={c.id} value={planilha ? c.name : String(c.id)}>{c.name}</option>
          ))}
        </select>

        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>por {r?.dataCampo}</span>
      </section>

      {calendario && (
        <section
          style={{
            display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 18,
            padding: '12px 14px', border: '1px solid var(--ring)', borderRadius: 12, background: 'var(--surface)',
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
        <section style={{ display: 'grid', gap: 8, marginBottom: 18 }}>
          {alertas.map((a) => <div key={a} className="alert"><span>!</span><div>{a}</div></div>)}
        </section>
      )}

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 16 }}>
        <Kpi rotulo="Faturamento" valor={brl(k?.faturamento ?? 0)} rodape={`${num(k?.vendas ?? 0)} vendas no periodo`} destaque />
        <Kpi rotulo="Ticket medio" valor={brl(k?.ticketMedio ?? 0)} rodape="por venda fechada" />
        {planilha ? (
          <Kpi rotulo="Conversas" valor={num(k?.conversas ?? 0)} rodape="conversas distintas com venda" />
        ) : (
          <>
            <Kpi rotulo="Leads" valor={num(k?.leads ?? 0)} rodape={`pessoas distintas · ${num(k?.conversas ?? 0)} conversas`} />
            <Kpi rotulo="Taxa de conversao" valor={pct(k?.taxaConversao ?? 0)} rodape="vendas sobre leads" />
          </>
        )}
        <Kpi rotulo="Reservas" valor={num(k?.reservas ?? 0)} rodape="numeros de reserva distintos" />
        <Kpi
          rotulo="Atendentes com venda"
          valor={num(dados?.atendentes.filter((a) => a.nome !== 'Sem atendente' && a.vendas > 0).length ?? 0)}
          rodape="no periodo selecionado"
        />
      </section>

      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.55fr) minmax(0, 1fr)', gap: 12, marginBottom: 16 }} className="grid-2">
        <div className="card">
          <h2 className="card-title">Faturamento por dia</h2>
          <p className="card-sub">Soma das vendas do periodo, agrupada por {r?.dataCampo ?? 'dia'}.</p>
          <TimeSeries dados={dados?.serie ?? []} />
        </div>

        <div className="card">
          <h2 className="card-title">{r?.dimensao ?? 'Faturamento por canal'}</h2>
          <p className="card-sub">{r?.dimensaoSub ?? ''}</p>
          <BarList larguraRotulo={132} formatar={brl} itens={dimItens(dados?.canais)} />
        </div>
      </section>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2 className="card-title">Ranking de atendentes</h2>
        <p className="card-sub">
          Ordenado por faturamento. A linha &ldquo;Sem atendente&rdquo; mede o quanto escapa da atribuicao.
        </p>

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
              {(dados?.atendentes ?? []).map((a) => (
                <tr key={a.nome}>
                  <td style={{ color: a.nome === 'Sem atendente' ? 'var(--ink-muted)' : undefined }}>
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
          <h2 className="card-title">{r?.secundaria}</h2>
          <p className="card-sub">{r?.secundariaSub}</p>
          <BarList larguraRotulo={170} cor="var(--series-3)" formatar={brl} itens={dimItens(dados.hoteis)} />
        </section>
      )}

      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.55fr)', gap: 12, marginBottom: 16 }} className="grid-2">
        <div className="card">
          <h2 className="card-title">{r?.perfis ?? 'Perfis'}</h2>
          <p className="card-sub">{r?.perfisSub ?? ''}</p>
          <BarList
            larguraRotulo={168}
            cor="var(--series-2)"
            formatar={num}
            vazio="Nada preenchido no periodo."
            itens={(dados?.motivos ?? []).map((m) => ({ chave: m.motivo, rotulo: m.motivo, valor: m.total }))}
          />
        </div>

        <div className="card">
          <h2 className="card-title">Ultimas vendas</h2>
          <p className="card-sub">Mais recentes primeiro.</p>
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
        <section className="card">
          <h2 className="card-title">A revisar</h2>
          <p className="card-sub">
            Linhas fora dos totais por valor atipico ou zerado. Corrija na planilha e o painel se ajusta na proxima importacao.
          </p>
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
                      {v.url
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

function Kpi({ rotulo, valor, rodape, destaque }: { rotulo: string; valor: string; rodape: string; destaque?: boolean }) {
  return (
    <div className="card" style={destaque ? { borderColor: 'color-mix(in srgb, var(--series-1) 35%, var(--ring))' } : undefined}>
      <div className="kpi-label">{rotulo}</div>
      <div className="kpi-value" style={destaque ? { color: 'var(--series-1)' } : undefined}>{valor}</div>
      <div className="kpi-foot">{rodape}</div>
    </div>
  )
}

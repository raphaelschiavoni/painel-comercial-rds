import { listAgents, listConversations, listInboxes, type CwConversation } from './chatwoot'
import { env } from './env'
import { norm, pickAttr, toMoney, toText } from './parse'
import { getMeta, logSync, setMeta, upsertAgents, upsertConversations, upsertInboxes, type ConversationRow } from './db'
import { reconstruirIdentidades } from './identidade'

/** Converte a conversa da API no formato achatado que o painel consulta. */
export function mapConversation(c: CwConversation): ConversationRow {
  const attrs = c.custom_attributes ?? {}
  const labels = Array.isArray(c.labels) ? c.labels : []
  const alvo = norm(env.labelVenda)

  return {
    id: c.id,
    inbox_id: c.inbox_id ?? null,
    status: c.status ?? null,
    assignee_id: c.meta?.assignee?.id ?? null,
    assignee_name: c.meta?.assignee?.available_name ?? c.meta?.assignee?.name ?? null,
    contact_id: c.meta?.sender?.id ?? null,
    contact_name: c.meta?.sender?.name ?? null,
    contact_phone: c.meta?.sender?.phone_number ?? null,
    labels: JSON.stringify(labels),
    has_label_venda: labels.some((l) => norm(l) === alvo) ? 1 : 0,
    value: toMoney(pickAttr(attrs, env.attrValor, ['valor', 'faturad', 'venda_valor'])),
    reason: toText(pickAttr(attrs, env.attrMotivo, ['nao_venda', 'naovenda', 'motivo', 'perda'])),
    booking: toText(pickAttr(attrs, env.attrReserva, ['reserva', 'booking'])),
    created_at: c.created_at ?? 0,
    last_activity_at: c.last_activity_at ?? c.created_at ?? 0,
    updated_at: c.updated_at ?? 0,
  }
}

export async function syncReferenceData() {
  const [agents, inboxes] = await Promise.all([listAgents(), listInboxes()])
  upsertAgents(agents.map((a) => ({
    id: a.id, name: a.available_name ?? a.name, email: a.email, thumbnail: a.thumbnail, role: a.role,
  })))
  upsertInboxes(inboxes.map((i) => ({ id: i.id, name: i.name, channel_type: i.channel_type })))
  // A lista de usuarios do Chatwoot e o que decide quem saiu da empresa e qual
  // grafia de nome e a oficial, entao as identidades sao refeitas junto.
  const ident = reconstruirIdentidades()
  return { agents: agents.length, inboxes: inboxes.length, ...ident }
}

/**
 * Sync incremental: pega tudo que mudou na janela configurada.
 * Com `updated_within` o Chatwoot ignora a paginacao e devolve o conjunto inteiro.
 */
export async function syncIncremental(windowSeconds = env.syncWindow) {
  const started = Math.floor(Date.now() / 1000)
  try {
    const { conversations } = await listConversations({ status: 'all', updatedWithin: windowSeconds })
    upsertConversations(conversations.map(mapConversation))
    setMeta('last_incremental_at', String(started))
    logSync('incremental', started, conversations.length)
    return { fetched: conversations.length }
  } catch (e) {
    logSync('incremental', started, 0, e instanceof Error ? e.message : String(e))
    throw e
  }
}

export interface BackfillProgress {
  running: boolean
  page: number
  fetched: number
  total: number
  startedAt: number
  finishedAt: number | null
  error: string | null
}

// No dev do Next cada rota carrega seu proprio registro de modulos, entao o
// progresso precisa morar no globalThis para ser o mesmo objeto em todas elas.
const g = globalThis as unknown as { __cwbi_backfill?: BackfillProgress }
const state: BackfillProgress = (g.__cwbi_backfill ??= {
  running: false, page: 0, fetched: 0, total: 0, startedAt: 0, finishedAt: null, error: null,
})

export function backfillState(): BackfillProgress {
  return { ...state }
}

/**
 * Carga historica completa. Percorre todas as paginas de conversas.
 * O Chatwoot devolve 25 por pagina; paramos quando uma pagina vier vazia
 * ou quando ja tivermos visto todos os ids esperados.
 */
export async function runBackfill(onPage?: (p: BackfillProgress) => void) {
  if (state.running) return backfillState()
  Object.assign(state, {
    running: true, page: 0, fetched: 0, total: 0,
    startedAt: Math.floor(Date.now() / 1000), finishedAt: null, error: null,
  })
  const started = state.startedAt

  try {
    await syncReferenceData()
    let page = 1
    const seen = new Set<number>()

    // O Chatwoot devolve por ultima atividade decrescente, entao paramos assim
    // que a pagina inteira for mais antiga que a janela configurada — nao
    // adianta varrer 120 mil conversas para um painel dos ultimos meses.
    const corte = Math.floor(Date.now() / 1000) - env.backfillDias * 86400

    for (;;) {
      const { conversations, counts } = await listConversations({ page, status: 'all' })
      if (page === 1) state.total = counts.all_count ?? 0
      if (!conversations.length) break

      // A lista se move enquanto paginamos; se uma pagina inteira ja e conhecida,
      // chegamos ao fim util.
      const novas = conversations.filter((c) => !seen.has(c.id))
      for (const c of conversations) seen.add(c.id)
      upsertConversations(conversations.map(mapConversation))

      state.page = page
      state.fetched = seen.size
      onPage?.(backfillState())

      if (!novas.length) break
      if (conversations.every((c) => (c.last_activity_at ?? c.created_at ?? 0) < corte)) break
      page += 1
      if (page > 8000) break // trava de seguranca

      // Respiro para nao martelar o Chatwoot de producao.
      if (env.syncPausaMs > 0) await new Promise((r) => setTimeout(r, env.syncPausaMs))
    }

    setMeta('last_backfill_at', String(Math.floor(Date.now() / 1000)))
    logSync('backfill', started, state.fetched)
  } catch (e) {
    state.error = e instanceof Error ? e.message : String(e)
    logSync('backfill', started, state.fetched, state.error)
  } finally {
    state.running = false
    state.finishedAt = Math.floor(Date.now() / 1000)
  }
  return backfillState()
}

export function needsBackfill(): boolean {
  return getMeta('last_backfill_at') === null
}

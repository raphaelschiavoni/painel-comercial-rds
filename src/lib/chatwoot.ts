import { env } from './env'

export interface CwAgent {
  id: number
  name: string
  available_name?: string
  email: string
  role: string
  thumbnail?: string
  availability_status?: string
}

export interface CwInbox {
  id: number
  name: string
  channel_type: string
}

export interface CwConversation {
  id: number
  account_id: number
  inbox_id: number
  status: string
  labels: string[]
  custom_attributes: Record<string, unknown> | null
  additional_attributes: Record<string, unknown> | null
  created_at: number
  last_activity_at: number
  updated_at: number
  waiting_since?: number
  first_reply_created_at?: number
  meta: {
    sender?: { id?: number; name?: string; phone_number?: string; email?: string }
    channel?: string
    assignee?: { id: number; name: string; available_name?: string; email?: string; thumbnail?: string }
    assignee_type?: string
    team?: { id: number; name: string }
  }
}

export interface CwAttributeDefinition {
  id: number
  attribute_display_name: string
  attribute_display_type: string
  attribute_key: string
  attribute_model: string
  attribute_values: string[]
}

class ChatwootError extends Error {
  constructor(public status: number, public url: string, body: string) {
    super(`Chatwoot ${status} em ${url}: ${body.slice(0, 300)}`)
    this.name = 'ChatwootError'
  }
}

function base() {
  return `${env.chatwootUrl}/api/v1/accounts/${env.accountId}`
}

async function call<T>(path: string, init?: RequestInit, attempt = 0): Promise<T> {
  const url = path.startsWith('http') ? path : `${base()}${path}`
  const res = await fetch(url, {
    ...init,
    headers: {
      api_access_token: env.token,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: 'no-store',
  })

  // 429/5xx: recuo exponencial curto, ate 3 tentativas.
  if ((res.status === 429 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt))
    return call<T>(path, init, attempt + 1)
  }
  if (!res.ok) throw new ChatwootError(res.status, url, await res.text())
  return (await res.json()) as T
}

export async function listAgents(): Promise<CwAgent[]> {
  return call<CwAgent[]>('/agents')
}

export async function listInboxes(): Promise<CwInbox[]> {
  const r = await call<{ payload: CwInbox[] }>('/inboxes')
  return r.payload ?? []
}

/** attribute_model: 0 = conversa, 1 = contato */
export async function listAttributeDefinitions(model: 0 | 1 = 0): Promise<CwAttributeDefinition[]> {
  return call<CwAttributeDefinition[]>(`/custom_attribute_definitions?attribute_model=${model}`)
}

export interface ConversationPage {
  conversations: CwConversation[]
  counts: { all_count: number; assigned_count: number; unassigned_count: number; mine_count: number }
}

/**
 * Uma pagina da listagem de conversas.
 * O Chatwoot pagina de 25 em 25 (CONVERSATION_RESULTS_PER_PAGE).
 */
export async function listConversations(opts: {
  page?: number
  status?: 'open' | 'resolved' | 'pending' | 'snoozed' | 'all'
  labels?: string[]
  inboxId?: number
  sortBy?: string
  /** Em segundos. Quando presente, o Chatwoot ignora a paginacao e devolve tudo da janela. */
  updatedWithin?: number
}): Promise<ConversationPage> {
  const q = new URLSearchParams()
  q.set('status', opts.status ?? 'all')
  if (opts.page) q.set('page', String(opts.page))
  if (opts.sortBy) q.set('sort_by', opts.sortBy)
  if (opts.inboxId) q.set('inbox_id', String(opts.inboxId))
  if (opts.updatedWithin) q.set('updated_within', String(opts.updatedWithin))
  for (const l of opts.labels ?? []) q.append('labels[]', l)

  const r = await call<{ data: { meta: ConversationPage['counts']; payload: CwConversation[] } }>(
    `/conversations?${q.toString()}`,
  )
  return { conversations: r.data?.payload ?? [], counts: r.data?.meta ?? { all_count: 0, assigned_count: 0, unassigned_count: 0, mine_count: 0 } }
}

export interface CwMessage {
  id: number
  message_type: number // 0 = entrada, 1 = saida, 2 = atividade
  content: string | null
  created_at: number
  sender?: { id?: number; name?: string; type?: string }
}

export async function listMessages(conversationId: number): Promise<CwMessage[]> {
  const r = await call<{ payload: CwMessage[] }>(`/conversations/${conversationId}/messages`)
  return r.payload ?? []
}

export { ChatwootError }

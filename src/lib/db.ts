import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { env } from './env'

let _db: DatabaseSync | null = null

export function db(): DatabaseSync {
  if (_db) return _db
  const path = resolve(process.cwd(), env.dbPath)
  mkdirSync(dirname(path), { recursive: true })
  const d = new DatabaseSync(path)
  d.exec('PRAGMA journal_mode = WAL')
  d.exec('PRAGMA synchronous = NORMAL')
  migrate(d)
  _db = d
  return d
}

function migrate(d: DatabaseSync) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id                INTEGER PRIMARY KEY,
      inbox_id          INTEGER,
      status            TEXT,
      assignee_id       INTEGER,
      assignee_name     TEXT,
      contact_id        INTEGER,
      contact_name      TEXT,
      contact_phone     TEXT,
      labels            TEXT NOT NULL DEFAULT '[]',
      has_label_venda   INTEGER NOT NULL DEFAULT 0,
      value             REAL    NOT NULL DEFAULT 0,
      reason            TEXT,
      booking           TEXT,
      created_at        INTEGER NOT NULL DEFAULT 0,
      last_activity_at  INTEGER NOT NULL DEFAULT 0,
      updated_at        REAL    NOT NULL DEFAULT 0,
      synced_at         INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_conv_created   ON conversations(created_at);
    CREATE INDEX IF NOT EXISTS idx_conv_activity  ON conversations(last_activity_at);
    CREATE INDEX IF NOT EXISTS idx_conv_assignee  ON conversations(assignee_id);
    CREATE INDEX IF NOT EXISTS idx_conv_inbox     ON conversations(inbox_id);
    CREATE INDEX IF NOT EXISTS idx_conv_value     ON conversations(value);

    CREATE TABLE IF NOT EXISTS sheet_sales (
      id              TEXT PRIMARY KEY,
      conversation_id INTEGER,
      data_inicio     TEXT,
      data_venda      TEXT,
      cliente         TEXT,
      whatsapp        TEXT,
      atendente       TEXT,
      equipe          TEXT,
      labels          TEXT NOT NULL DEFAULT '[]',
      valor           REAL NOT NULL DEFAULT 0,
      reserva         TEXT,
      url             TEXT,
      suspeita        INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_sale_data   ON sheet_sales(data_venda);
    CREATE INDEX IF NOT EXISTS idx_sale_atend  ON sheet_sales(atendente);
    CREATE INDEX IF NOT EXISTS idx_sale_equipe ON sheet_sales(equipe);
    CREATE INDEX IF NOT EXISTS idx_sale_conv   ON sheet_sales(conversation_id);

    -- ===================================================================
    -- vendas_online: faturamento da Omnibees, o motor de reserva do site.
    --
    -- O grao aqui e o MES, nao a venda: a planilha da Omnibees publica um
    -- total por hotel por mes, sem linha de venda, sem atendente e sem
    -- contagem de reservas. Entao nao da para dividir por dia nem montar
    -- ranking a partir dela, e o painel nao finge que da.
    -- ===================================================================
    CREATE TABLE IF NOT EXISTS vendas_online (
      mes   TEXT NOT NULL,          -- aaaa-mm
      hotel TEXT NOT NULL,
      valor REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (mes, hotel)
    );
    CREATE INDEX IF NOT EXISTS idx_online_mes ON vendas_online(mes);

    CREATE TABLE IF NOT EXISTS agents (
      id INTEGER PRIMARY KEY, name TEXT, email TEXT, thumbnail TEXT, role TEXT
    );
    CREATE TABLE IF NOT EXISTS inboxes (
      id INTEGER PRIMARY KEY, name TEXT, channel_type TEXT
    );
    -- Toda grafia de nome de atendente -> nome canonico. Ver identidade.ts.
    -- A chave e o texto CRU da coluna de origem, para o JOIN ser igualdade
    -- simples (o lower() do SQLite nao mexe em caractere acentuado).
    CREATE TABLE IF NOT EXISTS identidades (
      chave TEXT PRIMARY KEY,
      nome  TEXT NOT NULL,
      saiu  INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_ident_nome ON identidades(nome);

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY, value TEXT
    );
    CREATE TABLE IF NOT EXISTS sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT, started_at INTEGER, finished_at INTEGER,
      fetched INTEGER, error TEXT
    );
  `)
  criarVisoes(d)
}

/**
 * As visoes sao recriadas a cada subida: sao definicao, nao dado, e assim uma
 * mudanca de regra vale no deploy seguinte sem migracao.
 */
function criarVisoes(d: DatabaseSync) {
  d.exec(`
    DROP VIEW IF EXISTS vendas;
    DROP VIEW IF EXISTS vendas_planilha;

    -- ===================================================================
    -- vendas: UMA LINHA POR VENDA.
    --
    -- Era aqui a falha que mais doia. A fonte Chatwoot somava
    -- conversations.value, um valor por CONVERSA — mas 1.556 das 5.261
    -- conversas da planilha tem mais de uma venda (o cliente reservou de
    -- novo no mesmo atendimento), e o atributo do Chatwoot guarda so um
    -- desses valores. Resultado: no acumulado o painel perdia R$ 6,5
    -- milhoes (-33%), e na janela de 30 dias ele SOBRAVA 11,7%, porque
    -- jogava o valor inteiro da conversa na data de uma unica venda.
    --
    -- A planilha tem o grao certo: uma linha por venda, com data e valor
    -- proprios. Entao ela manda. O Chatwoot entra so com o que a planilha
    -- ainda nao registrou — que e justamente a venda de hoje, o pedaco
    -- "tempo real" do painel.
    -- ===================================================================
    CREATE VIEW vendas AS
      SELECT s.conversation_id                              AS conversation_id,
             s.valor                                        AS valor,
             CAST(strftime('%s', s.data_venda) AS INTEGER)  AS quando,
             s.data_venda                                   AS dia,
             s.atendente                                    AS atendente_planilha,
             s.equipe                                       AS equipe,
             s.reserva                                      AS reserva,
             s.cliente                                      AS cliente,
             s.labels                                       AS labels,
             'planilha'                                     AS fonte
        FROM sheet_sales s
       WHERE s.suspeita = 0 AND s.data_venda IS NOT NULL AND s.conversation_id IS NOT NULL
      UNION ALL
      SELECT c.id,
             c.value,
             c.last_activity_at,
             date(c.last_activity_at, 'unixepoch'),
             NULL, NULL, c.booking, c.contact_name, '[]',
             'chatwoot'
        FROM conversations c
       WHERE c.has_label_venda = 1 AND c.value > 0
         AND NOT EXISTS (
               SELECT 1 FROM sheet_sales s2
                WHERE s2.conversation_id = c.id
                  AND s2.suspeita = 0 AND s2.data_venda IS NOT NULL);

    -- ===================================================================
    -- vendas_planilha: a venda com o atendente unificado e a ORIGEM.
    --
    -- A coluna Equipe trocou de significado em abril de 2026. Antes
    -- guardava o setor ("central de reservas", "campo dos sonhos"); depois
    -- passou a guardar quem atendeu: RelayOn (time terceirizado) ou Rede
    -- dos Sonhos (equipe propria). Somar as duas taxonomias no mesmo
    -- grafico nao diz nada, e foi o que o painel vinha fazendo.
    --
    -- Aqui so o rotulo novo conta como origem. Para a venda sem rotulo
    -- vale, em ordem: a origem predominante do proprio atendente; depois,
    -- se esse atendente nunca aparece sob a RelayOn, a casa (as vendas da
    -- RelayOn chegam sempre rotuladas, entao a ausencia e informacao);
    -- por fim, se a venda e anterior a primeira venda RelayOn, a casa de
    -- novo, porque a terceirizada ainda nao existia.
    --
    -- O ATENDENTE tambem se completa aqui. A coluna Atendente da planilha
    -- vem vazia em 1.779 das 5.494 vendas (32%), e nesses casos quem
    -- atendeu a conversa esta no Chatwoot. Sem esse remendo, um terco do
    -- faturamento cai no balde "Sem atendente" e nao entra no ranking de
    -- ninguem — justamente a pergunta que o painel existe para responder.
    -- ===================================================================
    CREATE VIEW vendas_planilha AS
      WITH marcada AS (
        SELECT s.id, s.conversation_id, s.valor, s.data_venda, s.cliente, s.reserva,
               s.labels, s.suspeita,
               COALESCE(ip.nome, s.atendente, ic.nome, ag.name, c.assignee_name) AS atendente,
               s.atendente IS NULL AND COALESCE(ic.nome, ag.name, c.assignee_name) IS NOT NULL
                 AS atendente_do_chatwoot,
               CASE
                 WHEN s.equipe IS NULL                     THEN NULL
                 WHEN lower(s.equipe) LIKE '%relay%'       THEN 'RelayOn'
                 WHEN lower(s.equipe) LIKE '%rede dos s%'  THEN 'Rede dos Sonhos'
                 ELSE NULL
               END AS origem_rotulo
          FROM sheet_sales s
          LEFT JOIN identidades ip  ON ip.chave = s.atendente
          LEFT JOIN conversations c ON c.id = s.conversation_id
          LEFT JOIN agents ag       ON ag.id = c.assignee_id
          LEFT JOIN identidades ic  ON ic.chave = COALESCE(ag.name, c.assignee_name)
      ),
      dominante AS (
        SELECT atendente, origem_rotulo,
               ROW_NUMBER() OVER (PARTITION BY atendente ORDER BY SUM(valor) DESC) AS rn
          FROM marcada
         WHERE origem_rotulo IS NOT NULL AND atendente IS NOT NULL
         GROUP BY atendente, origem_rotulo
      ),
      por_atendente AS (
        SELECT atendente,
               MAX(CASE WHEN origem_rotulo = 'RelayOn' THEN 1 ELSE 0 END) AS tem_relay
          FROM marcada WHERE atendente IS NOT NULL GROUP BY atendente
      ),
      inicio_relay AS (
        SELECT MIN(data_venda) AS d FROM marcada WHERE origem_rotulo = 'RelayOn'
      )
      SELECT m.*,
             COALESCE(
               m.origem_rotulo,
               d.origem_rotulo,
               CASE WHEN p.tem_relay = 0 THEN 'Rede dos Sonhos' END,
               CASE WHEN (SELECT d FROM inicio_relay) IS NULL
                      OR m.data_venda < (SELECT d FROM inicio_relay)
                    THEN 'Rede dos Sonhos' END
             ) AS origem
        FROM marcada m
        LEFT JOIN dominante d    ON d.atendente = m.atendente AND d.rn = 1
        LEFT JOIN por_atendente p ON p.atendente = m.atendente;
  `)
}

export function getMeta(key: string): string | null {
  const row = db().prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

export function setMeta(key: string, value: string) {
  db().prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export interface ConversationRow {
  id: number
  inbox_id: number | null
  status: string | null
  assignee_id: number | null
  assignee_name: string | null
  contact_id: number | null
  contact_name: string | null
  contact_phone: string | null
  labels: string
  has_label_venda: number
  value: number
  reason: string | null
  booking: string | null
  created_at: number
  last_activity_at: number
  updated_at: number
}

const UPSERT = `
INSERT INTO conversations (
  id, inbox_id, status, assignee_id, assignee_name, contact_id, contact_name, contact_phone,
  labels, has_label_venda, value, reason, booking, created_at, last_activity_at, updated_at, synced_at
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  inbox_id = excluded.inbox_id,
  status = excluded.status,
  assignee_id = excluded.assignee_id,
  assignee_name = excluded.assignee_name,
  contact_id = excluded.contact_id,
  contact_name = excluded.contact_name,
  contact_phone = excluded.contact_phone,
  labels = excluded.labels,
  has_label_venda = excluded.has_label_venda,
  value = excluded.value,
  reason = excluded.reason,
  booking = excluded.booking,
  created_at = excluded.created_at,
  last_activity_at = excluded.last_activity_at,
  updated_at = excluded.updated_at,
  synced_at = excluded.synced_at
`

export function upsertConversations(rows: ConversationRow[]) {
  if (!rows.length) return
  const d = db()
  const stmt = d.prepare(UPSERT)
  const now = Math.floor(Date.now() / 1000)
  d.exec('BEGIN')
  try {
    for (const r of rows) {
      stmt.run(
        r.id, r.inbox_id, r.status, r.assignee_id, r.assignee_name, r.contact_id,
        r.contact_name, r.contact_phone, r.labels, r.has_label_venda, r.value,
        r.reason, r.booking, r.created_at, r.last_activity_at, r.updated_at, now,
      )
    }
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  }
}

export function upsertAgents(rows: { id: number; name: string; email: string; thumbnail?: string; role?: string }[]) {
  const stmt = db().prepare(
    `INSERT INTO agents(id,name,email,thumbnail,role) VALUES(?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, thumbnail=excluded.thumbnail, role=excluded.role`,
  )
  for (const a of rows) stmt.run(a.id, a.name, a.email, a.thumbnail ?? null, a.role ?? null)
}

export function upsertInboxes(rows: { id: number; name: string; channel_type: string }[]) {
  const stmt = db().prepare(
    `INSERT INTO inboxes(id,name,channel_type) VALUES(?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, channel_type=excluded.channel_type`,
  )
  for (const i of rows) stmt.run(i.id, i.name, i.channel_type)
}

export function logSync(kind: string, startedAt: number, fetched: number, error?: string) {
  db().prepare('INSERT INTO sync_log(kind, started_at, finished_at, fetched, error) VALUES(?,?,?,?,?)')
    .run(kind, startedAt, Math.floor(Date.now() / 1000), fetched, error ?? null)
}

export interface SheetSaleRow {
  id: string
  conversation_id: number | null
  data_inicio: string | null
  data_venda: string | null
  cliente: string | null
  whatsapp: string | null
  atendente: string | null
  equipe: string | null
  labels: string
  valor: number
  reserva: string | null
  url: string | null
  suspeita: number
}

/** Troca o conteudo inteiro da planilha de uma vez: a fonte e sempre a verdade. */
export function substituirVendasPlanilha(rows: SheetSaleRow[]) {
  const d = db()
  const stmt = d.prepare(
    `INSERT INTO sheet_sales
       (id, conversation_id, data_inicio, data_venda, cliente, whatsapp, atendente,
        equipe, labels, valor, reserva, url, suspeita)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  )
  d.exec('BEGIN')
  try {
    d.exec('DELETE FROM sheet_sales')
    for (const r of rows) {
      stmt.run(
        r.id, r.conversation_id, r.data_inicio, r.data_venda, r.cliente, r.whatsapp,
        r.atendente, r.equipe, r.labels, r.valor, r.reserva, r.url, r.suspeita,
      )
    }
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  }
}

export interface VendaOnlineRow {
  mes: string
  hotel: string
  valor: number
}

/**
 * Troca o conteudo inteiro da venda online de uma vez.
 *
 * Mesmo criterio da planilha de vendas: a planilha e a verdade, entao um mes
 * corrigido na origem corrige aqui no import seguinte, sem remendo.
 */
export function substituirVendasOnline(rows: VendaOnlineRow[]) {
  const d = db()
  const stmt = d.prepare('INSERT INTO vendas_online (mes, hotel, valor) VALUES (?,?,?)')
  d.exec('BEGIN')
  try {
    d.exec('DELETE FROM vendas_online')
    for (const r of rows) stmt.run(r.mes, r.hotel, r.valor)
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  }
}

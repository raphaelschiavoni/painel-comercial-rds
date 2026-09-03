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

    CREATE TABLE IF NOT EXISTS agents (
      id INTEGER PRIMARY KEY, name TEXT, email TEXT, thumbnail TEXT, role TEXT
    );
    CREATE TABLE IF NOT EXISTS inboxes (
      id INTEGER PRIMARY KEY, name TEXT, channel_type TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY, value TEXT
    );
    CREATE TABLE IF NOT EXISTS sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT, started_at INTEGER, finished_at INTEGER,
      fetched INTEGER, error TEXT
    );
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

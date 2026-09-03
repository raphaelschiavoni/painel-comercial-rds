// Popula o banco com dados ficticios para conferir o painel sem tocar no Chatwoot.
// Uso: node scripts/seed-demo.mjs
// Escreve em ./data/demo.db  ->  rode com  DB_PATH=./data/demo.db npm run dev
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const caminho = resolve(process.cwd(), process.env.DB_PATH ?? './data/demo.db')
mkdirSync(dirname(caminho), { recursive: true })
const d = new DatabaseSync(caminho)

d.exec(`
  DROP TABLE IF EXISTS conversations;
  DROP TABLE IF EXISTS agents;
  DROP TABLE IF EXISTS inboxes;
  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY, inbox_id INTEGER, status TEXT, assignee_id INTEGER,
    assignee_name TEXT, contact_id INTEGER, contact_name TEXT, contact_phone TEXT,
    labels TEXT NOT NULL DEFAULT '[]', has_label_venda INTEGER NOT NULL DEFAULT 0,
    value REAL NOT NULL DEFAULT 0, reason TEXT, booking TEXT,
    created_at INTEGER NOT NULL DEFAULT 0, last_activity_at INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL DEFAULT 0, synced_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE agents (id INTEGER PRIMARY KEY, name TEXT, email TEXT, thumbnail TEXT, role TEXT);
  CREATE TABLE inboxes (id INTEGER PRIMARY KEY, name TEXT, channel_type TEXT);
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS sync_log (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, started_at INTEGER, finished_at INTEGER, fetched INTEGER, error TEXT);
`)

const atendentes = [
  { id: 1, nome: 'Michelle Prado', peso: 1.35 },
  { id: 2, nome: 'Silmara Rocha', peso: 1.15 },
  { id: 3, nome: 'Renata Alves', peso: 1.0 },
  { id: 4, nome: 'Fabiana Souza', peso: 0.8 },
  { id: 5, nome: 'Tricya Lima', peso: 0.65 },
  { id: 6, nome: 'Lucas Micheline', peso: 0.5 },
]
const canais = [
  { id: 10, nome: 'WhatsAppPOS', tipo: 'Channel::Whatsapp', peso: 1.4 },
  { id: 11, nome: 'WhatsAppPAS', tipo: 'Channel::Whatsapp', peso: 1.2 },
  { id: 12, nome: 'WhatsAppCOS', tipo: 'Channel::Whatsapp', peso: 0.9 },
  { id: 13, nome: 'WhatsAppTES', tipo: 'Channel::Whatsapp', peso: 0.7 },
  { id: 14, nome: 'WhatsAppCAS', tipo: 'Channel::Whatsapp', peso: 0.5 },
  { id: 15, nome: 'EmailCentral', tipo: 'Channel::Email', peso: 0.3 },
]
const motivos = ['Preco acima do orcamento', 'Data indisponivel', 'Desistiu da viagem', 'Sem retorno do cliente', 'Fechou com concorrente']
const nomes = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elaine', 'Fabio', 'Gabriela', 'Helio', 'Isabela', 'Joao', 'Karina', 'Leandro', 'Marina', 'Nelson', 'Olivia', 'Paulo', 'Renata', 'Sergio', 'Tatiane', 'Vitor']
const sobrenomes = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Pereira', 'Costa', 'Almeida', 'Ferreira', 'Rodrigues', 'Martins']

const insAg = d.prepare('INSERT INTO agents(id,name,email,role) VALUES(?,?,?,?)')
for (const a of atendentes) insAg.run(a.id, a.nome, `${a.nome.split(' ')[0].toLowerCase()}@rededossonhos.com.br`, 'agent')
const insCa = d.prepare('INSERT INTO inboxes(id,name,channel_type) VALUES(?,?,?)')
for (const c of canais) insCa.run(c.id, c.nome, c.tipo)

// Sorteio ponderado simples.
function sortear(lista) {
  const total = lista.reduce((s, x) => s + x.peso, 0)
  let r = Math.random() * total
  for (const x of lista) { r -= x.peso; if (r <= 0) return x }
  return lista[lista.length - 1]
}

const agora = Math.floor(Date.now() / 1000)
const ins = d.prepare(`INSERT INTO conversations
  (id, inbox_id, status, assignee_id, assignee_name, contact_id, contact_name, contact_phone,
   labels, has_label_venda, value, reason, booking, created_at, last_activity_at, updated_at, synced_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)

d.exec('BEGIN')
let id = 100000
for (let dia = 119; dia >= 0; dia--) {
  // Fim de semana movimenta menos; ha uma tendencia leve de alta ao longo do periodo.
  const data = new Date((agora - dia * 86400) * 1000)
  const fds = data.getDay() === 0 || data.getDay() === 6
  const base = fds ? 9 : 17
  const tendencia = 1 + (119 - dia) / 400
  const qtd = Math.round(base * tendencia * (0.75 + Math.random() * 0.5))

  for (let i = 0; i < qtd; i++) {
    id++
    const canal = sortear(canais)
    // 12% das conversas ficam sem responsavel, para o alerta do painel ter o que mostrar.
    const semDono = Math.random() < 0.12
    const ag = semDono ? null : sortear(atendentes)
    const fechou = Math.random() < 0.24 * (ag ? ag.peso : 0.6)
    const quando = agora - dia * 86400 + Math.floor(Math.random() * 86400)

    let valor = 0, motivo = null, reserva = null, rotulos = ['cliente']
    if (fechou) {
      valor = Math.round((900 + Math.random() ** 2 * 7200) / 50) * 50
      reserva = String(70000 + Math.floor(Math.random() * 9000))
      rotulos = ['cliente', 'venda_lancada']
      // 4% marcam a venda mas esquecem o valor: e o segundo alerta do painel.
      if (Math.random() < 0.04) valor = 0
    } else if (Math.random() < 0.45) {
      motivo = motivos[Math.floor(Math.random() * motivos.length)]
    }

    ins.run(
      id, canal.id, fechou ? 'resolved' : (Math.random() < 0.3 ? 'open' : 'resolved'),
      ag?.id ?? null, ag?.nome ?? null,
      id, `${nomes[Math.floor(Math.random() * nomes.length)]} ${sobrenomes[Math.floor(Math.random() * sobrenomes.length)]}`,
      `+5519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      JSON.stringify(rotulos), rotulos.includes('venda_lancada') ? 1 : 0,
      valor, motivo, reserva, quando, quando + Math.floor(Math.random() * 7200), quando, agora,
    )
  }
}
d.exec('COMMIT')
d.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
  .run('last_backfill_at', String(agora))

const r = d.prepare('SELECT COUNT(*) AS n, SUM(value) AS v, SUM(CASE WHEN value>0 THEN 1 ELSE 0 END) AS vendas FROM conversations').get()
console.log(`\n  ${caminho}`)
console.log(`  ${r.n} conversas · ${r.vendas} vendas · R$ ${Math.round(r.v).toLocaleString('pt-BR')}\n`)
console.log('  Suba com:  DB_PATH=./data/demo.db npm run dev\n')

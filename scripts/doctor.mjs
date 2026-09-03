// Diagnostico da conexao com o Chatwoot.
// Uso: npm run doctor
try { process.loadEnvFile('.env') } catch { /* .env opcional */ }

const URL_BASE = (process.env.CHATWOOT_URL ?? '').replace(/\/+$/, '')
const CONTA = process.env.CHATWOOT_ACCOUNT_ID ?? '1'
const TOKEN = process.env.CHATWOOT_TOKEN ?? ''

if (!URL_BASE || !TOKEN) {
  console.error('\n  Configure CHATWOOT_URL e CHATWOOT_TOKEN no arquivo .env\n')
  process.exit(1)
}

const base = `${URL_BASE}/api/v1/accounts/${CONTA}`

async function get(path) {
  const res = await fetch(`${base}${path}`, {
    headers: { api_access_token: TOKEN, 'Content-Type': 'application/json' },
  })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} em ${path}\n${(await res.text()).slice(0, 400)}`)
  return res.json()
}

const linha = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`)

try {
  linha('Conexao')
  console.log(`  ${base}`)

  const agentes = await get('/agents')
  linha(`Atendentes (${agentes.length})`)
  for (const a of agentes) console.log(`  ${String(a.id).padStart(4)}  ${a.available_name ?? a.name}  <${a.email}>  [${a.role}]`)

  const inboxes = (await get('/inboxes')).payload ?? []
  linha(`Canais / caixas de entrada (${inboxes.length})`)
  for (const i of inboxes) console.log(`  ${String(i.id).padStart(4)}  ${i.name}  (${i.channel_type})`)

  const defs = await get('/custom_attribute_definitions?attribute_model=0')
  linha(`Atributos personalizados de CONVERSA (${defs.length})`)
  console.log('  chave                     tipo         nome exibido')
  for (const d of defs) {
    console.log(`  ${d.attribute_key.padEnd(24)}  ${String(d.attribute_display_type).padEnd(10)}  ${d.attribute_display_name}`)
    if (d.attribute_values?.length) console.log(`      opcoes: ${d.attribute_values.join(' | ')}`)
  }

  const amostra = await get('/conversations?status=all&page=1')
  const convs = amostra.data?.payload ?? []
  linha(`Amostra de conversas (${convs.length} de ${amostra.data?.meta?.all_count ?? '?'} no total)`)
  console.log(`  atribuidas: ${amostra.data?.meta?.assigned_count ?? '?'}   nao atribuidas: ${amostra.data?.meta?.unassigned_count ?? '?'}`)

  const comValor = convs.filter((c) => c.custom_attributes && Object.keys(c.custom_attributes).length)
  if (comValor.length) {
    console.log('\n  Exemplo de custom_attributes encontrado:')
    console.log(`  ${JSON.stringify(comValor[0].custom_attributes, null, 2).split('\n').join('\n  ')}`)
    console.log(`\n  Atendente da conversa ${comValor[0].id}: ${comValor[0].meta?.assignee?.name ?? '(nenhum)'}`)
    console.log(`  Rotulos: ${(comValor[0].labels ?? []).join(', ') || '(nenhum)'}`)
  } else {
    console.log('\n  Nenhuma conversa desta pagina tem atributos personalizados preenchidos.')
  }

  const rotulos = new Set()
  for (const c of convs) for (const l of c.labels ?? []) rotulos.add(l)
  linha('Rotulos vistos na amostra')
  console.log(`  ${[...rotulos].join(', ') || '(nenhum)'}`)

  linha('Sugestao de .env')
  const acha = (t) => defs.find((d) => d.attribute_key.toLowerCase().includes(t) || String(d.attribute_display_name).toLowerCase().includes(t))
  console.log(`  ATTR_VALOR=${acha('valor')?.attribute_key ?? 'valor_faturado'}`)
  console.log(`  ATTR_MOTIVO_NAO_VENDA=${acha('venda')?.attribute_key ?? 'nao_venda'}`)
  console.log(`  ATTR_RESERVA=${acha('reserva')?.attribute_key ?? 'reserva'}`)
  console.log('')
} catch (e) {
  console.error(`\n  FALHOU: ${e.message}\n`)
  process.exit(1)
}

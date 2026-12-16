function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback
  if (v === undefined || v === '') throw new Error(`Variavel de ambiente ausente: ${name}`)
  return v
}

export const env = {
  chatwootUrl: (process.env.CHATWOOT_URL ?? '').replace(/\/+$/, ''),
  accountId: process.env.CHATWOOT_ACCOUNT_ID ?? '1',
  token: process.env.CHATWOOT_TOKEN ?? '',
  attrValor: process.env.ATTR_VALOR ?? 'valor_faturado',
  attrMotivo: process.env.ATTR_MOTIVO_NAO_VENDA ?? 'nao_venda',
  attrReserva: process.env.ATTR_RESERVA ?? 'reserva',
  labelVenda: process.env.LABEL_VENDA ?? 'venda_lancada',
  syncInterval: Number(process.env.SYNC_INTERVAL ?? 300),
  syncWindow: Number(process.env.SYNC_WINDOW ?? 900),
  backfillDias: Number(process.env.BACKFILL_DIAS ?? 400),
  // Desligado de proposito: a carga historica sao milhares de requisicoes.
  backfillAutomatico: /^(1|true|sim)$/i.test(process.env.BACKFILL_AUTOMATICO ?? ''),
  syncPausaMs: Number(process.env.SYNC_PAUSA_MS ?? 400),
  dbPath: process.env.DB_PATH ?? './data/chatwoot-bi.db',
  // Em producao aponta para dentro do volume, senao os usuarios somem a cada deploy.
  configDir: (process.env.CONFIG_DIR ?? 'config').replace(/[\/]+$/, ''),
  webhookSecret: process.env.WEBHOOK_SECRET ?? '',
  sheetId: process.env.SHEET_ID ?? '',
  // Segundos entre uma releitura da planilha e a seguinte.
  //
  // 1800 (30 min), nao 900: a planilha de vendas tem 16 abas e cada ciclo
  // busca todas, entao 15 em 15 minutos dava ~1.600 requisicoes por dia
  // saindo do mesmo IP e o Google passou a recusar parte delas com 401. O
  // ciclo recusado nao atualiza nada e o painel fica com o numero anterior
  // ate o proximo dar certo. Metade dos ciclos, metade do risco — e uma
  // planilha de vendas nao muda de minuto em minuto.
  sheetInterval: Number(process.env.SHEET_INTERVAL ?? 1800),
  // Planilha da venda online (Omnibees). E outro arquivo, com outro formato:
  // matriz de mes x hotel em vez de uma linha por venda.
  sheetOnlineId: process.env.SHEET_ONLINE_ID ?? '',
  // A aba e achada pelo texto da primeira celula, nao pelo gid: gid muda
  // quando alguem recria a aba, o titulo nao. Ver online.ts/acharAba.
  sheetOnlineAba: process.env.SHEET_ONLINE_ABA ?? 'Omnibees',
  limiteSuspeito: Number(process.env.LIMITE_VALOR_SUSPEITO ?? 300000),
}

export function assertConfigured() {
  if (!env.chatwootUrl) throw new Error('CHATWOOT_URL nao configurada')
  if (!env.token) throw new Error('CHATWOOT_TOKEN nao configurado')
  req('CHATWOOT_ACCOUNT_ID', env.accountId)
}

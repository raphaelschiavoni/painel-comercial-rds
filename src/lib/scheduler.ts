import { env } from './env'
import { publish } from './bus'
import { needsBackfill, runBackfill, syncIncremental, syncReferenceData } from './sync'
import { importarPlanilha } from './sheet'

const g = globalThis as unknown as { __cwbi_sched?: boolean }

export function startScheduler() {
  if (g.__cwbi_sched) return
  g.__cwbi_sched = true

  // A planilha e independente do Chatwoot: importa mesmo sem token configurado.
  if (env.sheetId) {
    void (async () => {
      try {
        const r = await importarPlanilha()
        console.log(`[chatwoot-bi] planilha importada: ${r.vendas} vendas em ${r.abas} abas (${r.totalizadoresDescartados} totalizadores descartados, ${r.suspeitas} a revisar).`)
        publish('planilha')
      } catch (e) {
        console.error('[chatwoot-bi] import da planilha falhou:', e instanceof Error ? e.message : e)
      }
      setInterval(async () => {
        try { await importarPlanilha(); publish('planilha') }
        catch (e) { console.error('[chatwoot-bi] reimport da planilha falhou:', e instanceof Error ? e.message : e) }
      }, Math.max(300, env.sheetInterval) * 1000)
    })()
  }

  if (!env.chatwootUrl || !env.token) {
    console.warn('[chatwoot-bi] CHATWOOT_URL/CHATWOOT_TOKEN ausentes: sincronizacao com o Chatwoot desligada.')
    return
  }

  void (async () => {
    try {
      await syncReferenceData()
      if (needsBackfill()) {
        console.log('[chatwoot-bi] primeira execucao: iniciando carga historica...')
        await runBackfill((p) => {
          if (p.page % 20 === 0) console.log(`[chatwoot-bi] backfill pagina ${p.page} - ${p.fetched}/${p.total}`)
          publish('backfill')
        })
        console.log('[chatwoot-bi] carga historica concluida.')
        publish('sync')
      }
    } catch (e) {
      console.error('[chatwoot-bi] falha na carga inicial:', e)
    }

    setInterval(async () => {
      try {
        const r = await syncIncremental()
        if (r.fetched > 0) publish('sync')
      } catch (e) {
        console.error('[chatwoot-bi] sync incremental falhou:', e instanceof Error ? e.message : e)
      }
    }, Math.max(60, env.syncInterval) * 1000)
  })()
}

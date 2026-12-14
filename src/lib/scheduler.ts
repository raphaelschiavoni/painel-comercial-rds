import { env } from './env'
import { publish } from './bus'
import { needsBackfill, runBackfill, syncIncremental, syncReferenceData } from './sync'
import { importarPlanilha } from './sheet'
import { importarVendaOnline } from './online'
import { reconstruirIdentidades } from './identidade'

const g = globalThis as unknown as { __cwbi_sched?: boolean }

export function startScheduler() {
  if (g.__cwbi_sched) return
  g.__cwbi_sched = true

  // A planilha e independente do Chatwoot: importa mesmo sem token configurado.
  if (env.sheetId) {
    void (async () => {
      try {
        const r = await importarPlanilha()
        const id = reconstruirIdentidades()
        console.log(`[chatwoot-bi] planilha importada: ${r.vendas} vendas em ${r.abas} abas (${r.totalizadoresDescartados} totalizadores descartados, ${r.suspeitas} a revisar).`)
        console.log(`[chatwoot-bi] identidades: ${id.identidades} pessoas em ${id.grafias} grafias (${id.fundidas} com mais de uma grafia, ${id.sairam} fora do Chatwoot).`)
        publish('planilha')
      } catch (e) {
        console.error('[chatwoot-bi] import da planilha falhou:', e instanceof Error ? e.message : e)
      }
      setInterval(async () => {
        try { await importarPlanilha(); reconstruirIdentidades(); publish('planilha') }
        catch (e) { console.error('[chatwoot-bi] reimport da planilha falhou:', e instanceof Error ? e.message : e) }
      }, Math.max(300, env.sheetInterval) * 1000)
    })()
  }

  // A venda online tambem e independente: outra planilha, outro ritmo de
  // publicacao (o mes so fecha depois de virado). Importa junto com a de
  // vendas para o painel nunca ficar com uma fonte velha ao lado de outra
  // fresca, o que faria a participacao do online saltar sem motivo.
  if (env.sheetOnlineId) {
    void (async () => {
      const importar = async (quando: string) => {
        try {
          const r = await importarVendaOnline()
          console.log(`[chatwoot-bi] venda online ${quando}: ${r.meses} meses em ${r.hoteis} hoteis (${r.primeiro} a ${r.ultimo}).`)
          publish('venda-online')
        } catch (e) {
          console.error(`[chatwoot-bi] import da venda online falhou (${quando}):`, e instanceof Error ? e.message : e)
        }
      }
      await importar('importada')
      setInterval(() => void importar('reimportada'), Math.max(300, env.sheetInterval) * 1000)
    })()
  }

  if (!env.chatwootUrl || !env.token) {
    console.warn('[chatwoot-bi] CHATWOOT_URL/CHATWOOT_TOKEN ausentes: sincronizacao com o Chatwoot desligada.')
    return
  }

  void (async () => {
    try {
      await syncReferenceData()

      // A carga historica NAO roda sozinha. Ela pagina a conta inteira do
      // Chatwoot — milhares de requisicoes — e ja causou reclamacao quando
      // disparava a cada boot. Fica sob comando explicito:
      //   POST /api/sync?tipo=backfill
      // ou BACKFILL_AUTOMATICO=true, para quem sabe o que esta pedindo.
      if (needsBackfill()) {
        if (env.backfillAutomatico) {
          console.log('[chatwoot-bi] BACKFILL_AUTOMATICO ligado: iniciando carga historica...')
          await runBackfill((p) => {
            if (p.page % 20 === 0) console.log(`[chatwoot-bi] backfill pagina ${p.page} - ${p.fetched}/${p.total}`)
            publish('backfill')
          })
          console.log('[chatwoot-bi] carga historica concluida.')
          publish('sync')
        } else {
          console.log('[chatwoot-bi] banco sem historico do Chatwoot. A carga NAO sera feita sozinha.')
          console.log('[chatwoot-bi] Envie o chatwoot-bi.db para o volume, ou rode: POST /api/sync?tipo=backfill')
        }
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

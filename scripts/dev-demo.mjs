// Sobe o painel apontando para o banco de demonstracao, sem tocar no .env.
// A aba "Chatwoot ao vivo" mostra dados ficticios; a aba "Planilha" le a
// planilha de verdade. Chama o binario do Next direto (evita o .cmd, que o
// spawn do Windows recusa).
// O ID da planilha vem do ambiente: SHEET_ID=... npm run dev:demo
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const bin = require.resolve('next/dist/bin/next')

if (!process.env.SHEET_ID) {
  console.warn('[dev-demo] SHEET_ID ausente: a aba "Planilha" fica vazia.')
}

spawn(process.execPath, [bin, 'dev', '-p', '3005'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    DB_PATH: './data/demo.db',
    CHATWOOT_URL: '',
    CHATWOOT_TOKEN: '',
    SHEET_ID: process.env.SHEET_ID ?? '',
  },
}).on('exit', (c) => process.exit(c ?? 0))

// Sobe o painel apontando para o banco de demonstracao, sem tocar no .env.
// A aba "Chatwoot ao vivo" mostra dados ficticios; a aba "Planilha" le a
// planilha de verdade. Chama o binario do Next direto (evita o .cmd, que o
// spawn do Windows recusa).
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const bin = require.resolve('next/dist/bin/next')

spawn(process.execPath, [bin, 'dev', '-p', '3005'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    DB_PATH: './data/demo.db',
    CHATWOOT_URL: '',
    CHATWOOT_TOKEN: '',
    SHEET_ID: process.env.SHEET_ID ?? '1WGhMwfuJbNMk5WWFo1MupBSt6GdWhMlo5BWJGNBtg8U',
  },
}).on('exit', (c) => process.exit(c ?? 0))

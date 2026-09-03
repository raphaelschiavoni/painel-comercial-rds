import 'server-only'
import { startScheduler } from './scheduler'

// O agendador sobe junto com a primeira rota de API atingida.
// (Nao usamos instrumentation.ts: o Next tenta compila-lo tambem para o
// runtime edge, onde node:sqlite nao existe.)
startScheduler()

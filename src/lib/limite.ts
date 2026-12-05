import type { NextRequest } from 'next/server'

/**
 * Freio de tentativas de login, em memoria.
 *
 * Tres contadores na mesma janela: por IP, por usuario e um teto global. O
 * global existe porque IP se troca (botnet, cabecalho forjado atras de um
 * proxy mal configurado): mesmo assim ninguem testa mais que um punhado de
 * senhas por janela. So falhas contam; login certo zera o IP e o usuario.
 *
 * Memoria basta: o painel roda em um processo so. Reiniciar zera os
 * contadores, o que no pior caso devolve uma janela ao atacante.
 */

const JANELA_MS = 15 * 60 * 1000
const MAX_IP = 8
const MAX_USUARIO = 8
const MAX_GLOBAL = 60
const MAX_CHAVES = 5000

type Marca = { n: number; ate: number }
const g = globalThis as unknown as { __cwbi_limite?: Map<string, Marca> }
const marcas = (g.__cwbi_limite ??= new Map<string, Marca>())

function viva(chave: string, agora: number): Marca | null {
  const m = marcas.get(chave)
  if (!m) return null
  if (m.ate <= agora) { marcas.delete(chave); return null }
  return m
}

function somar(chave: string, agora: number) {
  const m = viva(chave, agora)
  if (m) { m.n++; return }
  if (marcas.size >= MAX_CHAVES) {
    for (const [k, v] of marcas) if (v.ate <= agora) marcas.delete(k)
    // Ainda cheio: e ataque distribuido. O teto global ja segura; nao cresce mais.
    if (marcas.size >= MAX_CHAVES) return
  }
  marcas.set(chave, { n: 1, ate: agora + JANELA_MS })
}

/**
 * IP de quem chamou. Atras da Cloudflare vale o `cf-connecting-ip`; senao, o
 * ULTIMO valor do x-forwarded-for, que e o que o proxy da frente acrescenta —
 * o primeiro quem escreve e o cliente.
 */
export function ipDe(req: NextRequest): string {
  const cf = req.headers.get('cf-connecting-ip')?.trim()
  if (cf) return cf.slice(0, 64)
  const xff = req.headers.get('x-forwarded-for')
  const ultimo = xff?.split(',').pop()?.trim()
  return (ultimo || 'desconhecido').slice(0, 64)
}

const chaves = (ip: string, usuario: string) => [
  ['ip:' + ip, MAX_IP],
  ['u:' + usuario.trim().toLowerCase().slice(0, 80), MAX_USUARIO],
  ['global', MAX_GLOBAL],
] as const

/** Segundos ate liberar, ou 0 se pode tentar. */
export function bloqueadoPor(ip: string, usuario: string): number {
  const agora = Date.now()
  let espera = 0
  for (const [chave, max] of chaves(ip, usuario)) {
    const m = viva(chave, agora)
    if (m && m.n >= max) espera = Math.max(espera, Math.ceil((m.ate - agora) / 1000))
  }
  return espera
}

export function registrarFalha(ip: string, usuario: string) {
  const agora = Date.now()
  for (const [chave] of chaves(ip, usuario)) somar(chave, agora)
}

export function registrarSucesso(ip: string, usuario: string) {
  marcas.delete('ip:' + ip)
  marcas.delete('u:' + usuario.trim().toLowerCase().slice(0, 80))
}

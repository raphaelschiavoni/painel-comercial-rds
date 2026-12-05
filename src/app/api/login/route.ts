import { NextRequest, NextResponse } from 'next/server'
import { autenticar } from '@/lib/senha'
import { COOKIE, assinar } from '@/lib/sessao'
import { bloqueadoPor, ipDe, registrarFalha, registrarSucesso } from '@/lib/limite'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const segredo = process.env.AUTH_SECRET ?? ''
  if (!segredo) {
    return NextResponse.json({ erro: 'AUTH_SECRET nao configurado no servidor.' }, { status: 500 })
  }

  let corpo: { usuario?: string; senha?: string } = {}
  try { corpo = await req.json() } catch { /* corpo invalido cai no 400 */ }

  // Limite de tamanho: senha gigante so serve para gastar CPU no scrypt.
  const nome = String(corpo.usuario ?? '').slice(0, 80)
  const senha = String(corpo.senha ?? '').slice(0, 200)
  const ip = ipDe(req)

  const espera = bloqueadoPor(ip, nome)
  if (espera > 0) {
    return NextResponse.json(
      { erro: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' },
      { status: 429, headers: { 'Retry-After': String(espera) } },
    )
  }

  const usuario = await autenticar(nome, senha)
  if (!usuario) {
    registrarFalha(ip, nome)
    // Mensagem unica de proposito: nao revela se o usuario existe.
    return NextResponse.json({ erro: 'Usuario ou senha invalidos.' }, { status: 401 })
  }

  registrarSucesso(ip, nome)

  const horas = Number(process.env.SESSAO_HORAS ?? 12)
  const res = NextResponse.json({ ok: true, usuario })
  res.cookies.set(COOKIE, await assinar(usuario, segredo, horas), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: horas * 3600,
  })
  return res
}

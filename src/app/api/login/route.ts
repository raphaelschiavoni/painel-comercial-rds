import { NextRequest, NextResponse } from 'next/server'
import { autenticar } from '@/lib/senha'
import { COOKIE, assinar } from '@/lib/sessao'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const segredo = process.env.AUTH_SECRET ?? ''
  if (!segredo) {
    return NextResponse.json({ erro: 'AUTH_SECRET nao configurado no servidor.' }, { status: 500 })
  }

  let corpo: { usuario?: string; senha?: string } = {}
  try { corpo = await req.json() } catch { /* corpo invalido cai no 400 */ }

  const usuario = autenticar(corpo.usuario ?? '', corpo.senha ?? '')
  if (!usuario) {
    // Mensagem unica de proposito: nao revela se o usuario existe.
    return NextResponse.json({ erro: 'Usuario ou senha invalidos.' }, { status: 401 })
  }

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

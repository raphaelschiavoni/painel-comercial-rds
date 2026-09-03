import { NextResponse, type NextRequest } from 'next/server'
import { COOKIE, verificar } from './lib/sessao'

// Tudo passa por aqui menos os arquivos estaticos e a propria tela de login.
// O `.*\..*` cobre qualquer arquivo com extensao (imagens, icones, fontes):
// listar um a um ja quebrou quando entrou a segunda versao do logotipo.
export const config = {
  matcher: ['/((?!_next/static|_next/image|.*\\..*).*)'],
}

// O webhook do Chatwoot nao tem cookie: ele se autentica pelo proprio segredo.
const LIVRES = new Set(['/login', '/api/login', '/api/webhook'])

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  if (LIVRES.has(pathname)) return NextResponse.next()

  const token = req.cookies.get(COOKIE)?.value ?? ''
  const sessao = await verificar(token, process.env.AUTH_SECRET ?? '')
  if (sessao) return NextResponse.next()

  // API responde 401 seco; navegacao vai para o login guardando o destino.
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ erro: 'nao autenticado' }, { status: 401 })
  }
  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.search = pathname === '/' ? '' : `?de=${encodeURIComponent(pathname)}`
  return NextResponse.redirect(url)
}

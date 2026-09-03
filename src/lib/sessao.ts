/**
 * Sessao assinada em cookie.
 *
 * Usa apenas Web Crypto, sem `node:crypto`, porque o middleware do Next roda no
 * runtime edge — e e la que a verificacao precisa acontecer, antes de qualquer
 * pagina renderizar.
 *
 * O token nao guarda segredo nenhum: e `{usuario, exp}` em claro mais um HMAC.
 * Sem a chave, ninguem forja; com o token, ninguem descobre a senha.
 */

const enc = new TextEncoder()

function paraB64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Devolve o ArrayBuffer direto: e o que a Web Crypto aceita como BufferSource. */
function deB64url(txt: string): ArrayBuffer {
  const s = atob(txt.replace(/-/g, '+').replace(/_/g, '/'))
  const buf = new ArrayBuffer(s.length)
  const out = new Uint8Array(buf)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return buf
}

async function chave(segredo: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
  )
}

export const COOKIE = 'painel_sessao'

export async function assinar(usuario: string, segredo: string, horas = 12): Promise<string> {
  const corpo = paraB64url(enc.encode(JSON.stringify({
    u: usuario,
    exp: Math.floor(Date.now() / 1000) + horas * 3600,
  })))
  const mac = await crypto.subtle.sign('HMAC', await chave(segredo), enc.encode(corpo))
  return `${corpo}.${paraB64url(new Uint8Array(mac))}`
}

export async function verificar(token: string, segredo: string): Promise<{ usuario: string } | null> {
  if (!token || !segredo) return null
  const [corpo, mac] = token.split('.')
  if (!corpo || !mac) return null
  try {
    const ok = await crypto.subtle.verify('HMAC', await chave(segredo), deB64url(mac), enc.encode(corpo))
    if (!ok) return null
    const dados = JSON.parse(new TextDecoder().decode(new Uint8Array(deB64url(corpo)))) as { u?: string; exp?: number }
    if (!dados.u || !dados.exp || dados.exp < Math.floor(Date.now() / 1000)) return null
    return { usuario: dados.u }
  } catch {
    return null
  }
}

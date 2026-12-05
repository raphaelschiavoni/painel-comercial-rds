import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { env } from './env'

/**
 * Senhas guardadas como hash scrypt, nunca em texto.
 *
 * Formato: `scrypt$<salt em hex>$<hash em hex>`. Mesmo com o arquivo de
 * usuarios em maos, ninguem recupera a senha original.
 *
 * So e importado pela rota de login, que roda no runtime nodejs — o middleware
 * nao encosta aqui.
 */

const N = 16384
const TAM = 32

export function gerarHash(senha: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(senha, salt, TAM, { N })
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

/** scrypt fora do laco de eventos: uma rajada de logins nao trava o painel. */
function derivar(senha: string, salt: Buffer, tam: number): Promise<Buffer> {
  return new Promise((ok, falha) => {
    scrypt(senha, salt, tam, { N }, (erro, chave) => (erro ? falha(erro) : ok(chave)))
  })
}

export async function conferirSenha(senha: string, guardado: string): Promise<boolean> {
  const [algo, saltHex, hashHex] = String(guardado ?? '').split('$')
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false
  try {
    const esperado = Buffer.from(hashHex, 'hex')
    const obtido = await derivar(senha, Buffer.from(saltHex, 'hex'), esperado.length)
    // Comparacao em tempo constante: senha errada nao pode "demorar diferente".
    return esperado.length === obtido.length && timingSafeEqual(esperado, obtido)
  } catch {
    return false
  }
}

export type Usuarios = Record<string, string>

/** Le <CONFIG_DIR>/usuarios.json. Sem arquivo, ninguem entra — e o padrao seguro. */
export function lerUsuarios(): Usuarios {
  try {
    const bruto = JSON.parse(readFileSync(`${env.configDir}/usuarios.json`, 'utf8')) as Record<string, unknown>
    const out: Usuarios = {}
    for (const [nome, valor] of Object.entries(bruto)) {
      if (nome.startsWith('_')) continue // chaves de comentario
      if (typeof valor === 'string') out[nome.toLowerCase()] = valor
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Confere usuario e senha.
 *
 * Quando o usuario nao existe, ainda assim roda um scrypt descartavel: sem
 * isso, "usuario inexistente" responderia mais rapido que "senha errada" e
 * daria para enumerar quem tem conta.
 */
export async function autenticar(usuario: string, senha: string): Promise<string | null> {
  const nome = String(usuario ?? '').trim().toLowerCase()
  const usuarios = lerUsuarios()
  const guardado = usuarios[nome]
  if (!guardado) {
    await conferirSenha(senha, `scrypt${'00'.repeat(16)}${'00'.repeat(TAM)}`)
    return null
  }
  return (await conferirSenha(senha, guardado)) ? nome : null
}

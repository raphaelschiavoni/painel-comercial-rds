// Cria ou troca a senha de um usuario do painel.
// Uso: node scripts/usuario.mjs <usuario> <senha>
import { randomBytes, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const [usuario, senha] = process.argv.slice(2)
if (!usuario || !senha) {
  console.error('\n  Uso: node scripts/usuario.mjs <usuario> <senha>\n')
  process.exit(1)
}
if (senha.length < 8) {
  console.error('\n  A senha precisa de pelo menos 8 caracteres.\n')
  process.exit(1)
}

const salt = randomBytes(16)
const hash = scryptSync(senha, salt, 32, { N: 16384 })
const registro = `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`

const pasta = (process.env.CONFIG_DIR ?? 'config').replace(/[\/]+$/, '')
const caminho = `${pasta}/usuarios.json`
mkdirSync(pasta, { recursive: true })
let dados = {}
if (existsSync(caminho)) {
  try { dados = JSON.parse(readFileSync(caminho, 'utf8')) } catch { dados = {} }
}
dados._comentario = 'Senhas guardadas como hash scrypt. Para criar ou trocar: node scripts/usuario.mjs <usuario> <senha>'
dados[usuario.toLowerCase()] = registro
writeFileSync(caminho, JSON.stringify(dados, null, 2) + '\n')

const quantos = Object.keys(dados).filter((k) => !k.startsWith('_')).length
console.log(`\n  Usuario "${usuario.toLowerCase()}" salvo em ${caminho}`)
console.log(`  O arquivo tem agora ${quantos} usuario(s).\n`)

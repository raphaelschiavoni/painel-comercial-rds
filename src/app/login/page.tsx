'use client'
import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

const TITULO = process.env.NEXT_PUBLIC_PAINEL_TITULO || 'Painel Comercial'

export default function Login() {
  return (
    <Suspense fallback={null}>
      <Capa />
    </Suspense>
  )
}

function Capa() {
  const router = useRouter()
  const params = useSearchParams()
  // So caminho interno: `//site` e `/\site` o navegador le como outro dominio.
  const pedido = params.get('de') || '/'
  const destino = /^\/(?![\/\\])/.test(pedido) && !/[\\\u0000-\u001f]/.test(pedido) ? pedido : '/'

  const [usuario, setUsuario] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function entrar(e: React.FormEvent) {
    e.preventDefault()
    if (enviando) return
    setEnviando(true)
    setErro(null)
    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario, senha }),
      })
      const j = (await r.json()) as { ok?: boolean; erro?: string }
      if (!r.ok || !j.ok) {
        setErro(j.erro ?? 'Nao foi possivel entrar.')
        setSenha('')
        return
      }
      // replace: o login nao deve ficar no historico do navegador.
      router.replace(destino)
      router.refresh()
    } catch {
      setErro('Servidor fora do ar. Tente de novo em instantes.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="capa">
      {/* Estrelas discretas, ecoando as do simbolo — sem virar enfeite. */}
      <div className="ceu" aria-hidden="true">
        {ESTRELAS.map((s, i) => (
          <span key={i} style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.t, height: s.t, opacity: s.o }} />
        ))}
      </div>

      <main className="cartao">
        <img src="/logo-rds-branco.png" alt="Hoteis Fazenda Rede dos Sonhos" className="marca" />
        <h1>{TITULO}</h1>

        <form onSubmit={entrar} noValidate>
          <label htmlFor="usuario">Usuario</label>
          <input
            id="usuario"
            name="usuario"
            autoComplete="username"
            autoFocus
            required
            value={usuario}
            onChange={(e) => setUsuario(e.target.value)}
            disabled={enviando}
          />

          <label htmlFor="senha">Senha</label>
          <input
            id="senha"
            name="senha"
            type="password"
            autoComplete="current-password"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            disabled={enviando}
          />

          {erro && <p className="erro" role="alert">{erro}</p>}

          <button type="submit" disabled={enviando || !usuario || !senha}>
            {enviando ? 'Entrando...' : 'Entrar'}
          </button>
        </form>

        <p className="rodape">Acesso restrito a equipe comercial.</p>
      </main>

      <style>{CSS}</style>
    </div>
  )
}

// Posicoes fixas: geradas aleatoriamente o servidor e o cliente discordariam.
const ESTRELAS = [
  { x: 8, y: 14, t: 3, o: 0.5 }, { x: 17, y: 42, t: 2, o: 0.35 }, { x: 12, y: 72, t: 2, o: 0.3 },
  { x: 26, y: 22, t: 2, o: 0.4 }, { x: 31, y: 62, t: 3, o: 0.3 }, { x: 44, y: 12, t: 2, o: 0.35 },
  { x: 39, y: 85, t: 2, o: 0.25 }, { x: 57, y: 28, t: 3, o: 0.4 }, { x: 63, y: 68, t: 2, o: 0.3 },
  { x: 71, y: 16, t: 2, o: 0.45 }, { x: 78, y: 48, t: 3, o: 0.35 }, { x: 84, y: 78, t: 2, o: 0.3 },
  { x: 91, y: 32, t: 2, o: 0.4 }, { x: 95, y: 62, t: 3, o: 0.25 }, { x: 50, y: 92, t: 2, o: 0.3 },
]

// A capa assume um visual so — o azul da marca — em vez de seguir o tema do
// sistema. E a primeira tela que o time ve; ela e a marca, nao a interface.
const CSS = `
.capa {
  position: fixed; inset: 0; display: grid; place-items: center; padding: 24px;
  background:
    radial-gradient(1100px 620px at 18% -10%, #1268bd 0%, transparent 62%),
    radial-gradient(900px 560px at 92% 108%, #073b74 0%, transparent 58%),
    linear-gradient(168deg, #0054a2 0%, #013767 58%, #01213f 100%);
  color: #fff; overflow: auto;
}
.ceu { position: absolute; inset: 0; pointer-events: none; }
.ceu span { position: absolute; background: #fff; border-radius: 50%; }

.cartao {
  position: relative; width: 100%; max-width: 418px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.16);
  backdrop-filter: blur(14px);
  border-radius: 16px; padding: 34px 32px 26px;
  box-shadow: 0 24px 60px rgba(0, 12, 28, 0.42);
}
/* Versao do logotipo para fundo escuro: texto em branco, simbolo em azul. */
.marca { display: block; width: 100%; max-width: 286px; height: auto; margin: 0 auto 22px; }
.cartao h1 {
  font-size: 19px; font-weight: 650; letter-spacing: -0.01em;
  margin: 0 0 26px; text-align: center;
  color: rgba(255, 255, 255, 0.9);
}
.cartao label {
  display: block; font-size: 12px; font-weight: 500; margin-bottom: 6px;
  color: rgba(255, 255, 255, 0.82);
}
.cartao input {
  width: 100%; margin-bottom: 16px; padding: 11px 13px;
  background: #fff;
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: 9px; color: #10243c; font-size: 14.5px; font-family: inherit;
  transition: box-shadow 140ms ease;
}
.cartao input:focus {
  outline: none;
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.35);
}
.cartao input:disabled { opacity: 0.7; }
.cartao button {
  width: 100%; margin-top: 6px; padding: 12px 16px;
  background: #fff; color: #013767;
  border: none; border-radius: 9px;
  font-size: 14.5px; font-weight: 650; font-family: inherit; cursor: pointer;
  transition: opacity 140ms ease, transform 90ms ease;
}
.cartao button:hover:not(:disabled) { opacity: 0.92; }
.cartao button:active:not(:disabled) { transform: translateY(1px); }
.cartao button:disabled { opacity: 0.45; cursor: not-allowed; }
.erro {
  margin: -4px 0 14px; padding: 9px 12px;
  background: rgba(208, 59, 59, 0.22);
  border: 1px solid rgba(255, 175, 175, 0.4);
  border-radius: 8px; font-size: 12.5px; color: #ffdede;
}
.rodape {
  margin: 22px 0 0; text-align: center; font-size: 11.5px;
  color: rgba(255, 255, 255, 0.4);
}
@media (max-width: 420px) { .cartao { padding: 28px 22px 22px; } }
`

import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: `${process.env.NEXT_PUBLIC_PAINEL_TITULO || 'Painel Comercial'} · Rede dos Sonhos`,
  description: 'Faturamento por atendente, canal e periodo, em tempo real.',
  icons: { icon: '/logo-rds.png' },
}

/**
 * Decide o tema antes de a tela pintar.
 *
 * O padrao e o claro, mesmo em maquina configurada no escuro: o painel fica
 * aberto o dia inteiro em sala de reuniao e em telao, e foi assim que ele foi
 * desenhado. Quem preferir o escuro troca no botao e a escolha fica guardada
 * no proprio navegador.
 *
 * Roda inline, antes do React, senao a tela pisca branca-escura-branca a cada
 * carregamento.
 */
const TEMA_INICIAL = `try{var t=localStorage.getItem('painel-tema');document.documentElement.dataset.theme=t==='escuro'?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // O HTML entregue pelo servidor ja vem claro, para valer tambem com o
    // JavaScript bloqueado. Quando a pessoa tiver escolhido o escuro, o
    // script abaixo troca o atributo antes da hidratacao — e e exatamente por
    // isso que o aviso de divergencia fica suprimido aqui: a diferenca e
    // intencional e so neste no.
    <html lang="pt-BR" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEMA_INICIAL }} />
      </head>
      <body>{children}</body>
    </html>
  )
}

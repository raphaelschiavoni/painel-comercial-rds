import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: `${process.env.NEXT_PUBLIC_PAINEL_TITULO || 'Painel Comercial'} · Rede dos Sonhos`,
  description: 'Faturamento por atendente, canal e periodo, em tempo real.',
  icons: { icon: '/logo-rds.png' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  )
}

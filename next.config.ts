import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',
  // Permite compilar para outra pasta enquanto o `npm run dev` continua rodando.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
}

export default nextConfig

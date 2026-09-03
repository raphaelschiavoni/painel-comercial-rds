# Node 24: o painel usa o `node:sqlite` nativo (precisa de 22.5+) e assim nao
# ha dependencia compilada para instalar.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

FROM node:24-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Variaveis NEXT_PUBLIC_* entram no bundle do navegador na COMPILACAO, nao na
# execucao. Mudar uma delas exige rebuild — as demais sao lidas em runtime.
ARG NEXT_PUBLIC_PAINEL_TITULO="Painel Comercial"
ARG NEXT_PUBLIC_POLL_SEGUNDOS="300"
ENV NEXT_PUBLIC_PAINEL_TITULO=$NEXT_PUBLIC_PAINEL_TITULO
ENV NEXT_PUBLIC_POLL_SEGUNDOS=$NEXT_PUBLIC_POLL_SEGUNDOS

RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3005
ENV HOSTNAME=0.0.0.0
# Banco e arquivos de configuracao vivem no volume: sobrevivem ao deploy.
ENV DB_PATH=/app/data/chatwoot-bi.db
ENV CONFIG_DIR=/app/data/config

RUN addgroup -g 1001 -S nodejs && adduser -S painel -u 1001

COPY --from=builder /app/public ./public
COPY --from=builder --chown=painel:nodejs /app/.next/standalone ./
COPY --from=builder --chown=painel:nodejs /app/.next/static ./.next/static
# O script de criar usuario roda dentro do container.
COPY --from=builder /app/scripts ./scripts
# Semente de apelidos, caso o volume esteja vazio na primeira subida.
COPY --from=builder /app/config ./config-padrao

RUN mkdir -p /app/data/config && chown -R painel:nodejs /app/data

COPY --chown=painel:nodejs docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

USER painel
EXPOSE 3005

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]

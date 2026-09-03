#!/bin/sh
set -e

# O volume comeca vazio. Copiamos os arquivos de configuracao padrao apenas
# quando ainda nao existirem, para nunca sobrescrever o que ja esta la.
mkdir -p "$CONFIG_DIR"
for f in /app/config-padrao/*.json; do
  [ -e "$f" ] || continue
  destino="$CONFIG_DIR/$(basename "$f")"
  if [ ! -e "$destino" ]; then
    cp "$f" "$destino"
    echo "[painel] config inicial: $destino"
  fi
done

if [ ! -e "$CONFIG_DIR/usuarios.json" ]; then
  echo "[painel] AVISO: nenhum usuario cadastrado — o login vai recusar todo mundo."
  echo "[painel] Crie um com: node scripts/usuario.mjs <usuario> <senha>"
fi

if [ ! -e "$DB_PATH" ]; then
  echo "[painel] AVISO: banco nao encontrado em $DB_PATH."
  echo "[painel] Ele sera criado vazio e a carga historica vai varrer o Chatwoot inteiro."
  echo "[painel] Para evitar isso, envie o chatwoot-bi.db existente para o volume antes de subir."
fi

exec "$@"

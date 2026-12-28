#!/bin/bash
# Põe uma versão do PDV no ar.   atualizar.sh [ref]     (padrão: origin/main)
# Compila ao lado, troca o atalho `atual` e volta para a anterior se não subir.
# Não roda sozinho de propósito: a loja escolhe a hora de trocar de versão.
set -euo pipefail
cd /
BASE=/opt/pdv
REF="${1:-origin/main}"
exec 9>/run/pdv-atualizar.lock
flock -n 9 || { echo "já há uma atualização rodando"; exit 1; }
g() { runuser -u pdv -- git -C "$BASE/repo" "$@"; }
g fetch -q origin
SHA=$(g rev-parse "$REF^{commit}")
# Sem este arquivo a versão sairia com o nome da BrasSaco.
g cat-file -e "$SHA:app/lib/marca.ts" 2>/dev/null || { echo "a versão $REF ainda não tem a marca configurável"; exit 1; }
DEST="$BASE/versoes/${SHA:0:10}"
if [[ ! -f "$DEST/.pronta" ]]; then
  rm -rf "$DEST"
  install -d -o pdv -g pdv "$DEST"
  g archive "$SHA" | runuser -u pdv -- tar x -C "$DEST"
  # nice: o sistema da fábrica divide o único processador com este build.
  runuser -u pdv -- env HOME="$BASE/casa" nice -n 15 bash -c '
    set -euo pipefail; cd "$1"; set -a; . /opt/pdv/marca.env; set +a
    npm ci --no-audit --no-fund; npm run build' _ "$DEST"
  touch "$DEST/.pronta"
fi
ANTERIOR=$(readlink "$BASE/atual" || true)
apontar() { ln -sfn "$1" "$BASE/atual.novo"; mv -T "$BASE/atual.novo" "$BASE/atual"; systemctl restart pdv; }
no_ar() {
  for _ in $(seq 30); do
    curl -fsS -m 3 http://127.0.0.1:3001/saude 2>/dev/null | grep -q 'ok · ' && return 0
    sleep 1
  done
  return 1
}
apontar "$DEST"
if ! no_ar; then
  echo "a versão ${SHA:0:10} não subiu" >&2
  if [[ -n "$ANTERIOR" ]]; then apontar "$ANTERIOR"; echo "voltei para $ANTERIOR" >&2; fi
  exit 1
fi
# Guarda esta e a anterior.
find "$BASE/versoes" -mindepth 1 -maxdepth 1 -type d ! -path "$DEST" ! -path "${ANTERIOR:-$DEST}" -exec rm -rf {} +
echo "no ar: ${SHA:0:10}"

#!/bin/bash
# Backup diário do banco do PDV, com restauração de prova. Guarda 14 dias.
set -euo pipefail
umask 077
BASE=/root/backups-pdv
MANTER=14
TS=$(date +%Y%m%d-%H%M%S)
PROVA="prova_${TS//-/_}"
ARQ="$BASE/.parcial-$TS.gz"
# A senha é lida DENTRO do container: na linha de comando apareceria no `ps`.
no_mongo() { docker exec -i pdv-mongo bash -c "$1"; }
CONF='umask 077; printf "password: %s\n" "$MONGO_INITDB_ROOT_PASSWORD" > /tmp/c.yml;'
AUT='--config=/tmp/c.yml -u root --authenticationDatabase admin --quiet'
js() { docker exec -i -e ALVO="$1" pdv-mongo mongosh --quiet --norc admin --file /dev/stdin; }
contagem() {
  js "$1" <<'JS'
db.auth("root", process.env.MONGO_INITDB_ROOT_PASSWORD)
const d = db.getSiblingDB(process.env.ALVO)
print(d.getCollectionNames().sort().map((c) => c + "|" + d[c].countDocuments()).join("\n"))
JS
}
limpar() {
  rm -f "$ARQ"
  js "$PROVA" >/dev/null 2>&1 <<'JS' || true
db.auth("root", process.env.MONGO_INITDB_ROOT_PASSWORD)
if (process.env.ALVO.startsWith("prova_")) db.getSiblingDB(process.env.ALVO).dropDatabase()
JS
}
trap limpar EXIT
mkdir -p "$BASE"
ANTES=$(contagem pdv)
no_mongo "$CONF mongodump $AUT --db=pdv --archive --gzip" > "$ARQ"
DEPOIS=$(contagem pdv)
no_mongo "$CONF mongorestore $AUT --archive --gzip --nsFrom='pdv.*' --nsTo='$PROVA.*'" < "$ARQ"
RESTAURADO=$(contagem "$PROVA")
if [[ -z "$RESTAURADO" || ( "$RESTAURADO" != "$ANTES" && "$RESTAURADO" != "$DEPOIS" ) ]]; then
  echo "ERRO: a restauração não confere com o original" >&2
  exit 1
fi
mv "$ARQ" "$BASE/pdv-$TS.archive.gz"
find "$BASE" -maxdepth 1 -name 'pdv-*.archive.gz' | sort | head -n -"$MANTER" | xargs -r rm -f --
echo "backup concluído e conferido: $BASE/pdv-$TS.archive.gz ($(grep -c . <<<"$RESTAURADO") coleções)"

#!/bin/bash
# Prepara a VPS para o PDV: swap, usuário, MongoDB, segredos e serviços.
# Pode rodar de novo: não troca senha nem apaga dado que já exista.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
BASE=/opt/pdv
[[ -f "$BASE/marca.env" ]] || { echo "crie antes $BASE/marca.env (variáveis em app/lib/marca.ts)"; exit 1; }

if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/60-swap.conf
  sysctl -q -p /etc/sysctl.d/60-swap.conf
fi

id pdv &>/dev/null || useradd --system --home-dir "$BASE/casa" --shell /usr/sbin/nologin pdv
install -d -o pdv -g pdv "$BASE/casa" "$BASE/versoes" "$BASE/repo"
install -d -m 700 "$BASE/mongo"

if [[ ! -f "$BASE/mongo/.env" ]]; then
  (
    umask 077
    printf 'MONGO_ROOT_PASSWORD=%s\nMONGO_APP_PASSWORD=%s\n' \
      "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > "$BASE/mongo/.env"
  )
fi
if [[ ! -f "$BASE/mongo/keyfile" ]]; then
  ( umask 077; openssl rand -base64 756 > "$BASE/mongo/keyfile" )
  chown 999:999 "$BASE/mongo/keyfile"
  chmod 400 "$BASE/mongo/keyfile"
fi
install -m 644 "$AQUI/mongo.compose.yml" "$BASE/mongo/compose.yml"
( cd "$BASE/mongo" && docker compose up -d --quiet-pull )

. "$BASE/mongo/.env"
export APP="$MONGO_APP_PASSWORD"
preparar() {
  docker exec -i -e APP pdv-mongo mongosh --quiet --norc admin --file /dev/stdin <<'JS'
db.auth("root", process.env.MONGO_INITDB_ROOT_PASSWORD)
try { rs.status() } catch (e) {
  if (e.codeName !== "NotYetInitialized") throw e
  rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })
}
for (let i = 0; i < 60 && !db.hello().isWritablePrimary; i++) sleep(500)
const pdv = db.getSiblingDB("pdv")
if (!pdv.getUser("pdv")) pdv.createUser({ user: "pdv", pwd: process.env.APP, roles: ["readWrite", "dbAdmin"] })
print("mongo pronto")
JS
}
for i in $(seq 30); do
  if preparar 2>/dev/null | grep -q "mongo pronto"; then echo "MongoDB pronto"; break; fi
  if [[ $i = 30 ]]; then preparar; exit 1; fi
  sleep 2
done

if [[ ! -f "$BASE/pdv.env" ]]; then
  (
    umask 077
    printf 'SESSION_SECRET=%s\nDATABASE_URL=%s\n' "$(openssl rand -hex 32)" \
      "mongodb://pdv:$MONGO_APP_PASSWORD@127.0.0.1:27017/pdv?replicaSet=rs0&directConnection=true" > "$BASE/pdv.env"
  )
fi

install -m 755 "$AQUI/backup.sh" "$AQUI/atualizar.sh" "$BASE/"
install -m 644 "$AQUI/pdv.service" "$AQUI/pdv-backup.service" "$AQUI/pdv-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q pdv
systemctl enable -q --now pdv-backup.timer
ufw deny 3001/tcp comment 'pdv: so pelo nginx' >/dev/null
echo "servidor pronto; agora: $BASE/atualizar.sh <ref>"

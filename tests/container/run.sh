#!/usr/bin/env bash
# Black-box test of the production image with the real compose.yaml and operator scripts, behind a
# TLS reverse proxy, against the Dovecot fixture on an isolated network. Needs root (chown to UID
# 10001) and a built image. Creates only mgw-test-* Docker objects. KEEP=1 leaves the stack running.
# Usage: tests/container/run.sh [image]
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
image="${1:-mailgateway-mcp:1.0.0}"
work="${MGW_WORK:-$(mktemp -d /tmp/mgw-container.XXXXXX)}"
port=39443
url="https://127.0.0.1:$port"  # not "localhost": only IPv4 is published
export COMPOSE_PROJECT_NAME=mgw-test

cleanup() {
  [ "${KEEP:-0}" = 1 ] && { echo "left running; work dir: $work"; return; }
  docker rm -f mgw-test-proxy >/dev/null 2>&1 || true
  (cd "$work" && docker compose down -v >/dev/null 2>&1) || true
  docker network disconnect mgw-test-mail mgw-test-imap >/dev/null 2>&1 || true
  docker network rm mgw-test-mail mgw-test-edge >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

bash "$root/tests/fixtures/imap/up.sh"
# Internal (no route out) but with addresses the SSRF policy treats as public.
docker network create --internal --subnet 11.22.33.0/24 mgw-test-mail >/dev/null
docker network create mgw-test-edge >/dev/null
docker network connect --alias imap.test.local mgw-test-mail mgw-test-imap
edge_subnet="$(docker network inspect mgw-test-edge --format '{{(index .IPAM.Config 0).Subnet}}')"

mkdir -p "$work/scripts" "$work/fixture-ca" "$work/proxy-certs"
cp "$root/compose.yaml" "$root/tests/container/compose.override.yaml" "$work/"
cp "$root/scripts/"*.sh "$work/scripts/"
cp "$root/tests/fixtures/imap/certs/ca.crt" "$work/fixture-ca/"
chmod 0755 "$work/fixture-ca" && chmod 0644 "$work/fixture-ca/ca.crt"
cat > "$work/.env" <<ENV
MAILGATEWAY_IMAGE=$image
PUBLIC_BASE_URL=$url
NPM_NETWORK=mgw-test-edge
TRUST_PROXY=$edge_subnet
ALLOWED_IMAP_HOSTS=imap.test.local
ENV

certs="$root/tests/fixtures/imap/certs"
openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$work/proxy-certs/proxy.key" -out "$work/proxy.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > "$work/ext"
openssl x509 -req -in "$work/proxy.csr" -CA "$certs/ca.crt" -CAkey "$certs/ca.key" -CAcreateserial -days 7 \
  -extfile "$work/ext" -out "$work/proxy-certs/proxy.crt" 2>/dev/null

openssl rand -hex 16 > "$work/admin-password"
chmod 0600 "$work/admin-password"
ADMIN_PASSWORD_FILE="$work/admin-password" "$work/scripts/bootstrap.sh" admin

docker run -d --name mgw-test-proxy --network mgw-test-edge -p "127.0.0.1:$port:443" \
  -v "$root/tests/container/nginx.conf:/etc/nginx/nginx.conf:ro" -v "$work/proxy-certs:/certs:ro" \
  nginx:1.29-alpine >/dev/null
for _ in $(seq 1 50); do
  curl -fsS --cacert "$certs/ca.crt" "$url/health/ready" >/dev/null 2>&1 && break
  sleep 0.2
done

export MGW_URL="$url" MGW_STATE="$work/state.json" MGW_ADMIN_PASSWORD_FILE="$work/admin-password"
export NODE_EXTRA_CA_CERTS="$certs/ca.crt"
driver() { (cd "$root" && node --import tsx tests/container/driver.ts "$1"); }

CURL_CA_BUNDLE="$certs/ca.crt" "$work/scripts/smoke.sh" "$url"
driver setup

cid="$(cd "$work" && docker compose ps -q mailgateway)"
hardening="$(docker inspect "$cid" --format '{{.Config.User}} ro={{.HostConfig.ReadonlyRootfs}} drop={{.HostConfig.CapDrop}} sec={{.HostConfig.SecurityOpt}} mem={{.HostConfig.Memory}} published={{len .HostConfig.PortBindings}}')"
echo "$hardening"
[ "$hardening" = "10001:10001 ro=true drop=[ALL] sec=[no-new-privileges:true] mem=1073741824 published=0" ] && echo "PASS hardening"

(cd "$work" && docker compose restart mailgateway >/dev/null && docker compose up -d --wait >/dev/null 2>&1)
driver verify

backup="$("$work/scripts/backup.sh" | sed -n 's/^backup written: //p')"
driver revoke
"$work/scripts/restore.sh" "$(basename "$backup")" >/dev/null
driver verify
echo "PASS backup and restore"

openssl rand -hex 24 > "$work/passphrase"
mkdir -p "$work/secret-backup" "$work/restored-secrets"
chown 10001:10001 "$work/passphrase" "$work/secret-backup" "$work/restored-secrets"
(
  cd "$work"
  run() { docker compose run --rm --no-deps -T -v "$work/secret-backup:/out" -v "$work/restored-secrets:/restored" \
    -v "$work/passphrase:/passphrase:ro" mailgateway mgw "$@"; }
  run backup-secrets /out/secrets.bin --passphrase-file /passphrase >/dev/null
  run restore-secrets /out/secrets.bin /restored --passphrase-file /passphrase >/dev/null
)
cmp "$work/secrets/master_key" "$work/restored-secrets/master_key"
cmp "$work/secrets/cursor_key" "$work/restored-secrets/cursor_key"
echo "PASS encrypted secrets backup round trip"

openssl rand -out "$work/secrets/master_key_v2" 32
chown 10001:10001 "$work/secrets/master_key_v2" && chmod 0400 "$work/secrets/master_key_v2"
cat >> "$work/.env" <<ENV
MASTER_KEY_FILE=/run/secrets/master_key_v2
MASTER_KEY_VERSION=2
MASTER_KEY_OLD_FILES=1:/run/secrets/master_key
ENV
rotated="$(cd "$work" && docker compose run --rm --no-deps -T mailgateway mgw reencrypt 2>/dev/null)"
[ "$rotated" = "re-encrypted 1 account password(s) with key version 2" ] || { echo "FAIL rotation: $rotated"; exit 1; }
(cd "$work" && docker compose up -d --wait >/dev/null 2>&1)
driver verify
echo "PASS master key rotation"

link="$(cd "$work" && docker compose run --rm --no-deps -T mailgateway mgw reset-link --username alice 2>/dev/null)"
grep -q "^$url/reset#token=" <<<"$link" && echo "PASS reset link from the CLI"
ls "$work"/data/backups/mailgateway-*.sqlite >/dev/null && echo "PASS backups on disk"

logs="$(cd "$work" && docker compose logs --no-color 2>&1)"
token="$(node -p "require('$work/state.json').token")"
for needle in "$token" "fixture-alice-pass" "$(cat "$work/admin-password")" "14L4a" "warranty service"; do
  if grep -qF -- "$needle" <<<"$logs"; then echo "FAIL a secret or mail content appears in the logs"; exit 1; fi
done
echo "PASS logs contain no secret or mail content"
if grep -qaF -- "fixture-alice-pass" "$work"/data/mailgateway.sqlite* || grep -qaF -- "$token" "$work"/data/mailgateway.sqlite*; then
  echo "FAIL plaintext secret at rest"; exit 1
fi
echo "PASS no plaintext password or key at rest"

if docker run --rm --network none -e PUBLIC_BASE_URL=https://x.example "$image" >"$work/nosecret.log" 2>&1; then
  echo "FAIL started without secrets"; exit 1
fi
echo "PASS refuses to start without secrets: $(tail -n1 "$work/nosecret.log" | cut -c1-120)"
echo "ALL CONTAINER CHECKS PASSED"

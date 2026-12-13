#!/usr/bin/env bash
# First install on a Docker host: data/secret directories, key files, first administrator.
# Usage: sudo scripts/bootstrap.sh <admin-username>
# Without a terminal, set ADMIN_PASSWORD_FILE to a file holding the password (deleted by you afterwards).
set -euo pipefail
cd "$(dirname "$0")/.."
username="${1:?usage: scripts/bootstrap.sh <admin-username>}"
[ -f .env ] || { echo "Create .env from .env.example first" >&2; exit 1; }
umask 077
mkdir -p data secrets
# The container runs as UID 10001 and must own both directories (needs root).
chown 10001:10001 data secrets
chmod 0700 data secrets
docker compose run --rm --no-deps -v "$PWD/secrets:/out" mailgateway mgw generate-secrets /out
if [ -n "${ADMIN_PASSWORD_FILE:-}" ]; then
  install -o 10001 -g 10001 -m 0400 "$ADMIN_PASSWORD_FILE" data/.admin-password
  trap 'rm -f data/.admin-password' EXIT
  docker compose run --rm --no-deps -T mailgateway mgw bootstrap-admin --username "$username" --password-file /data/.admin-password
else
  docker compose run --rm --no-deps mailgateway mgw bootstrap-admin --username "$username"
fi
docker compose up -d --wait
echo "Started. Back up ./secrets separately from the database (docs/backup-restore.md)."

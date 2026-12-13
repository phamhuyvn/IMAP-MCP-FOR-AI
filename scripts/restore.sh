#!/usr/bin/env bash
# Replaces the database with a backup from ./data/backups. The service is stopped meanwhile.
# Usage: scripts/restore.sh mailgateway-<timestamp>.sqlite
set -euo pipefail
cd "$(dirname "$0")/.."
file="${1:?usage: scripts/restore.sh <file name in data/backups>}"
name="$(basename "$file")"
docker compose run --rm --no-deps -T mailgateway mgw verify-backup "/data/backups/$name"
docker compose stop mailgateway
docker compose run --rm --no-deps -T mailgateway mgw restore "/data/backups/$name"
docker compose up -d --wait mailgateway

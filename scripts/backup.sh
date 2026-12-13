#!/usr/bin/env bash
# Consistent online database backup into ./data/backups. KEEP=14 newest files are retained.
# The key files are NOT included; see docs/backup-restore.md.
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose exec -T mailgateway mgw backup /data/backups --keep "${KEEP:-14}"

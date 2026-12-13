#!/usr/bin/env bash
# Deploys one published image to this compose project, and puts the previous one back if it fails.
# Meant to be the forced command of the CI deploy key, so the only input it accepts is an image tag.
# Usage: scripts/deploy.sh sha-<commit>
# .env must set DEPLOY_IMAGE (repository without a tag, e.g. ghcr.io/owner/mailgateway-mcp).
set -euo pipefail
cd "$(dirname "$0")/.."

tag="${SSH_ORIGINAL_COMMAND:-${1:-}}"
[[ "$tag" =~ ^sha-[0-9a-f]{7,40}$ ]] || { echo "refused: expected a tag like sha-1a2b3c4" >&2; exit 2; }

setting() { sed -n "s/^$1=//p" .env | tail -n 1; }
use_image() { sed -i "s|^MAILGATEWAY_IMAGE=.*|MAILGATEWAY_IMAGE=$1|" .env; }

repository="$(setting DEPLOY_IMAGE)"
base_url="$(setting PUBLIC_BASE_URL)"
previous="$(setting MAILGATEWAY_IMAGE)"
[ -n "$repository" ] && [ -n "$base_url" ] && [ -n "$previous" ] ||
  { echo "refused: .env needs DEPLOY_IMAGE, PUBLIC_BASE_URL and MAILGATEWAY_IMAGE" >&2; exit 2; }
image="$repository:$tag"

exec 9>.deploy.lock
flock -w 600 9 || { echo "another deployment is still running" >&2; exit 3; }

# A stale stored login makes the registry refuse even a public image, so retry without credentials.
pull() {
  docker pull -q "$image" && return
  local anonymous status=0
  anonymous="$(mktemp -d)"
  DOCKER_CONFIG="$anonymous" docker pull -q "$image" || status=$?
  rm -rf "$anonymous"
  return "$status"
}
docker image inspect "$image" >/dev/null 2>&1 || pull
# No backup, no upgrade.
scripts/backup.sh

start() { docker compose up -d --wait && scripts/smoke.sh "$base_url"; }

use_image "$image"
if ! start; then
  echo "deployment of $image failed; restoring $previous" >&2
  use_image "$previous"
  start || echo "ROLLBACK ALSO FAILED: the service needs attention" >&2
  exit 1
fi
echo "deployed $image (previous: $previous)"

# Keep the three newest images of this gateway; other projects' images are never listed here.
docker images "$repository" --format '{{.Repository}}:{{.Tag}}' | grep -E ':sha-[0-9a-f]+$' | tail -n +4 |
  while read -r old; do
    [ "$old" = "$image" ] || [ "$old" = "$previous" ] || docker rmi "$old" >/dev/null || true
  done

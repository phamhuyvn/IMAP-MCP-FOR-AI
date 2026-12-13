#!/usr/bin/env bash
# Checks scripts/deploy.sh with stand-ins for docker, backup and smoke test; nothing real is touched.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/scripts" "$work/bin"
cp "$root/scripts/deploy.sh" "$work/scripts/"

cat >"$work/scripts/backup.sh" <<'EOF'
#!/usr/bin/env bash
echo backup >>calls
[ ! -e fail-backup ]
EOF
# The smoke test fails while .env points at the tag named in the "broken" file.
cat >"$work/scripts/smoke.sh" <<'EOF'
#!/usr/bin/env bash
echo "smoke $1" >>calls
! { [ -e broken ] && grep -q "MAILGATEWAY_IMAGE=.*$(cat broken)" .env; }
EOF
cat >"$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >>calls
# "missing": the image is not local yet. "stale-login": only anonymous pulls work.
if [ "$1 $2" = "image inspect" ] && [ -e missing ]; then exit 1; fi
if [ "$1" = pull ] && [ -e stale-login ] && [ -z "${DOCKER_CONFIG:-}" ]; then exit 1; fi
if [ "$1" = images ]; then printf '%s\n' repo/app:sha-4444444 repo/app:sha-3333333 repo/app:sha-2222222 repo/app:sha-1111111 repo/app:main; fi
EOF
chmod +x "$work/scripts/"*.sh "$work/bin/docker"
export PATH="$work/bin:$PATH"
cd "$work"

failed=0
expect() { # name command...
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "PASS $name"; else echo "FAIL $name"; failed=1; fi
}
reset() {
  rm -f calls broken fail-backup missing stale-login
  printf 'PUBLIC_BASE_URL=https://mail.example.test\nDEPLOY_IMAGE=repo/app\nMAILGATEWAY_IMAGE=repo/app:sha-3333333\n' >.env
}
deployed() { grep -qx "MAILGATEWAY_IMAGE=repo/app:$1" .env; }

reset
for bad in "" latest 'sha-1234567; rm -rf /' '$(id)' sha-XYZ; do
  expect "refuses '$bad'" bash -c '! SSH_ORIGINAL_COMMAND="$0" scripts/deploy.sh' "$bad"
done
expect "a refused tag changes nothing" bash -c '[ ! -e calls ]'

reset
expect "deploys a good image" env SSH_ORIGINAL_COMMAND=sha-4444444 scripts/deploy.sh
expect ".env names the new image" deployed sha-4444444
expect "backs up first" bash -c '[ "$(grep -nx backup calls | cut -d: -f1)" -lt "$(grep -n "compose up" calls | cut -d: -f1)" ]'
expect "removes only images beyond the newest three" bash -c '[ "$(grep "^docker rmi" calls)" = "docker rmi repo/app:sha-1111111" ]'

reset
echo sha-4444444 >broken
expect "reports a failed deployment" bash -c '! scripts/deploy.sh sha-4444444'
expect "restores the previous image" deployed sha-3333333
expect "starts it again" bash -c '[ "$(grep -c "compose up" calls)" = 2 ]'

reset
touch fail-backup
expect "stops when the backup fails" bash -c '! scripts/deploy.sh sha-4444444'
expect "leaves the running image alone" deployed sha-3333333

reset
touch missing stale-login
expect "pulls anonymously when the stored login is refused" env -u DOCKER_CONFIG scripts/deploy.sh sha-4444444
expect "then deploys it" deployed sha-4444444

exit "$failed"

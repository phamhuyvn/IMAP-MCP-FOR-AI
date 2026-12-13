#!/usr/bin/env bash
# Black-box checks of a running instance; no credentials needed.
# Usage: scripts/smoke.sh https://mcp-mail.example.com
set -uo pipefail
base="${1:?usage: scripts/smoke.sh <public base url>}"
base="${base%/}"
failed=0

check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (expected $2, got $3)"; failed=1; fi
}
status() { curl -sS -o /dev/null --max-time 15 -w '%{http_code}' "$@"; }

check "health live" 200 "$(status "$base/health/live")"
check "health ready" 200 "$(status "$base/health/ready")"
check "web UI" 200 "$(status "$base/")"
check "MCP without token" 401 "$(status -X POST "$base/mcp" -H 'content-type: application/json' -d '{}')"
check "MCP with wrong token" 401 "$(status -X POST "$base/mcp" -H 'authorization: Bearer mgw_invalid' -H 'content-type: application/json' -d '{}')"
check "MCP foreign origin" 403 "$(status -X POST "$base/mcp" -H 'origin: https://evil.example' -H 'content-type: application/json' -d '{}')"
check "API without session" 401 "$(status "$base/api/v1/accounts")"
headers="$(curl -sSI --max-time 15 "$base/")"
for header in content-security-policy x-content-type-options referrer-policy; do
  if grep -qi "^$header:" <<<"$headers"; then echo "PASS header $header"; else echo "FAIL header $header missing"; failed=1; fi
done
exit "$failed"

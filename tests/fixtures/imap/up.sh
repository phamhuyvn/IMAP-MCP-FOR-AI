#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/certs.sh"
docker build -q -t mgw-test-imap "$here" >/dev/null
docker rm -f mgw-test-imap >/dev/null 2>&1 || true
docker run -d --name mgw-test-imap -p 127.0.0.1:31993:993 -p 127.0.0.1:31143:143 \
  -v "$here/certs:/certs:ro" mgw-test-imap >/dev/null
for _ in $(seq 1 50); do
  if echo | openssl s_client -connect 127.0.0.1:31993 -CAfile "$here/certs/ca.crt" 2>/dev/null | grep -q 'Verify return code: 0'; then
    echo "IMAP fixture ready on 127.0.0.1:31993 (TLS) and 127.0.0.1:31143 (STARTTLS)"
    exit 0
  fi
  sleep 0.2
done
docker logs mgw-test-imap >&2
exit 1

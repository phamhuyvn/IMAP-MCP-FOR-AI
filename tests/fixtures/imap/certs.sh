#!/usr/bin/env bash
# Creates a throwaway CA and server certificate for the IMAP fixture (git-ignored).
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)/certs"
[ -f "$dir/server.crt" ] && exit 0
mkdir -p "$dir"
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=MailGateway Test CA" \
  -keyout "$dir/ca.key" -out "$dir/ca.crt" -addext "basicConstraints=critical,CA:TRUE" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=imap.test.local" -keyout "$dir/server.key" -out "$dir/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:imap.test.local\nextendedKeyUsage=serverAuth\n' > "$dir/ext"
openssl x509 -req -in "$dir/server.csr" -CA "$dir/ca.crt" -CAkey "$dir/ca.key" -CAcreateserial -days 30 -extfile "$dir/ext" -out "$dir/server.crt" 2>/dev/null
chmod 0644 "$dir/server.key" "$dir/server.crt" "$dir/ca.crt"

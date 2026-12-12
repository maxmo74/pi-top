#!/usr/bin/env bash
# Run from repo root. The tarball exercised here is also the release artifact.
set -euo pipefail
artifact=$1
tmp=$(mktemp -d)
pid=''
trap 'if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
npm install --prefix "$tmp" --legacy-peer-deps --ignore-scripts --no-audit --no-fund "$artifact"
cli="$tmp/node_modules/.bin/pi-top"
"$cli" --help >/dev/null
if "$cli" serve --host 0.0.0.0 --port 18787 >"$tmp/refused" 2>&1; then exit 1; fi
grep -q 'require a bearer token' "$tmp/refused"
PI_TOP_REMOTE_TOKEN=fixture "$cli" serve --port 18787 --server-port 1 >"$tmp/log" 2>&1 & pid=$!
for _ in {1..60}; do kill -0 "$pid" || { cat "$tmp/log"; exit 1; }; if curl -fsS http://127.0.0.1:18787/health 2>/dev/null | grep -qx ok; then break; fi; sleep 0.25; done
base=http://127.0.0.1:18787
[[ $(curl -fsS "$base/health") == ok ]]
[[ $(curl -s -o /dev/null -w '%{http_code}' "$base/metrics?token=fixture") == 401 ]]
curl -fsS --max-time 20 -H 'Authorization: Bearer fixture' "$base/metrics" | node -e 'process.stdin.on("data", c => chunks.push(c)).on("end", () => { if(JSON.parse(Buffer.concat(chunks)).v !== 1) process.exit(1); }); const chunks=[];'

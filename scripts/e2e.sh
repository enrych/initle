#!/usr/bin/env bash
# Build the web app, start a fresh local Worker (with local D1), run the smoke + browser E2E tests.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-8787}"
VITE_ADSENSE_CLIENT=off pnpm --filter web build
if curl -sf "http://localhost:$PORT/api/health" >/dev/null 2>&1; then
  echo "Port $PORT is already serving something. Stop it or set PORT=..." >&2
  exit 1
fi
# A throwaway VAPID key pair per run, in a temp env file (wrangler logs env-file values as hidden, unlike --var).
VAPID_ENV="$(mktemp)"
node --input-type=module -e '
const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const pub = Buffer.from(await crypto.subtle.exportKey("raw", k.publicKey)).toString("base64url");
console.log(`VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${(await crypto.subtle.exportKey("jwk", k.privateKey)).d}`);
' >"$VAPID_ENV"
# Own process group so cleanup also stops wrangler's child processes (workerd).
setsid bash -c "cd apps/server && exec npx wrangler dev --port $PORT --env-file $VAPID_ENV --var PUSH_ALLOW_HTTP:1 --var FACEOFF_TEST_MS:8000 --var RACE_TEST_MS:8000 --var GOOGLE_CLIENT_ID:test-client --var GOOGLE_CLIENT_SECRET:test-secret --var GOOGLE_AUTH_URL:http://localhost:8799/auth --var GOOGLE_TOKEN_URL:http://localhost:8799/token" >/tmp/initle-wrangler.log 2>&1 &
WRANGLER=$!
trap 'kill -- -$WRANGLER 2>/dev/null || true; rm -f "$VAPID_ENV"' EXIT
for _ in $(seq 1 60); do curl -sf "http://localhost:$PORT/api/health" >/dev/null && break; sleep 1; done
node apps/server/scripts/smoke.mjs "http://localhost:$PORT"
node e2e/google.mjs "http://localhost:$PORT"
node e2e/invites.mjs "http://localhost:$PORT"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/party.mjs "http://localhost:$PORT" "${SHOTS:-}"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/friends.mjs "http://localhost:$PORT" "${SHOTS:-}"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/account.mjs "http://localhost:$PORT" "${SHOTS:-}"
node e2e/faceoff.mjs "http://localhost:$PORT"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/faceoff-ui.mjs "http://localhost:$PORT" "${SHOTS:-}"

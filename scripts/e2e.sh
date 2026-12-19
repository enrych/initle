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
# Daily/Solo progress tokens are HMAC-signed: a throwaway key per run (production sets the PROGRESS_SECRET secret).
PROGRESS_SECRET="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
# Own process group so cleanup also stops wrangler's child processes (workerd).
# setsid is missing on macOS, so fall back to a plain background shell (cleanup then also pkills wrangler).
SETSID=$(command -v setsid || true)
$SETSID bash -c "cd apps/server && exec npx wrangler dev --port $PORT --env-file $VAPID_ENV --var PUSH_ALLOW_HTTP:1 --var PROGRESS_SECRET:$PROGRESS_SECRET --var RACE_TEST_MS:8000 --var GOOGLE_CLIENT_ID:test-client --var GOOGLE_CLIENT_SECRET:test-secret --var GOOGLE_AUTH_URL:http://localhost:8799/auth --var GOOGLE_TOKEN_URL:http://localhost:8799/token --var POSTHOG_HOST:http://localhost:8796 --var POSTHOG_KEY:test" >/tmp/initle-wrangler.log 2>&1 &
WRANGLER=$!
NOSECRET_PORT=$((PORT + 3))
NOSECRET=""
NOSECRET_STATE="$(mktemp -d)"
cleanup() {
  for pid_port in "$WRANGLER:$PORT" "$NOSECRET:$NOSECRET_PORT"; do
    pid="${pid_port%%:*}" port="${pid_port##*:}"
    [ -n "$pid" ] || continue
    if [ -n "$SETSID" ]; then kill -- -"$pid" 2>/dev/null || true; else pkill -f "wrangler dev --port $port" 2>/dev/null || true; fi
  done
  rm -rf "$VAPID_ENV" "$NOSECRET_STATE"
}
trap cleanup EXIT
for _ in $(seq 1 60); do curl -sf "http://localhost:$PORT/api/health" >/dev/null && break; sleep 1; done
node apps/server/scripts/smoke.mjs "http://localhost:$PORT"
node e2e/posthog.mjs "http://localhost:$PORT"
node e2e/cheat.mjs "http://localhost:$PORT"
node e2e/google.mjs "http://localhost:$PORT"
node e2e/invites.mjs "http://localhost:$PORT"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/party.mjs "http://localhost:$PORT" "${SHOTS:-}"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/friends.mjs "http://localhost:$PORT" "${SHOTS:-}"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/account.mjs "http://localhost:$PORT" "${SHOTS:-}"
NODE_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}" node e2e/invites-ui.mjs "http://localhost:$PORT" "${SHOTS:-}"
# Last: spends the IP's friend-request budget for a minute.
node apps/server/scripts/ratelimit.mjs "http://localhost:$PORT"
# Fail closed: a second, short-lived Worker without PROGRESS_SECRET (own port, state, inspector; empty env file
# so a local .dev.vars can't supply one). Daily/Solo guesses must answer 503.
: >"$NOSECRET_STATE/empty.env"
# It also starts from a pre-#44 players table (no account_id), to check the backfill on its first cold start.
node e2e/backfill.mjs seed "$NOSECRET_STATE"
$SETSID bash -c "cd apps/server && exec npx wrangler dev --port $NOSECRET_PORT --inspector-port $((PORT + 1004)) --persist-to $NOSECRET_STATE --env-file $NOSECRET_STATE/empty.env" >/tmp/initle-wrangler-nosecret.log 2>&1 &
NOSECRET=$!
for _ in $(seq 1 60); do curl -sf "http://localhost:$NOSECRET_PORT/api/health" >/dev/null && break; sleep 1; done
node e2e/nosecret.mjs "http://localhost:$NOSECRET_PORT"
node e2e/backfill.mjs check "http://localhost:$NOSECRET_PORT" "$NOSECRET_STATE"

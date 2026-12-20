#!/usr/bin/env bash
# Build the web app, start a fresh local Worker (with local D1), run the smoke + browser E2E suites in parallel.
#
#   scripts/e2e.sh                  every suite
#   scripts/e2e.sh party friends    only these suites (the Worker(s) they need start, nothing else)
#
# Suites: smoke posthog google cheat invites party friends account invites-ui ratelimit nosecret maintenance
# (invites-ui runs as two halves at once, invites-ui-asks and invites-ui-play; either can be named alone).
# Env: E2E_PORT_BASE (default 8787; every port derives from it, see e2e/ports.mjs), E2E_TIME_SCALE (default 5:
# room timers run that many times faster on the test Worker), SHOTS=dir (screenshots, one folder per suite),
# E2E_SKIP_BUILD=1 (reuse apps/web/dist).
set -euo pipefail
cd "$(dirname "$0")/.."

ALL=(posthog google smoke cheat invites party friends account invites-ui-asks invites-ui-play nosecret maintenance ratelimit)
SUITES=()
for s in "$@"; do if [ "$s" = invites-ui ]; then SUITES+=(invites-ui-asks invites-ui-play); else SUITES+=("$s"); fi; done
[ ${#SUITES[@]} -gt 0 ] || SUITES=("${ALL[@]}")
for s in "${SUITES[@]}"; do
  case " ${ALL[*]} " in *" $s "*) ;; *) echo "Unknown suite: $s (one of: ${ALL[*]})" >&2; exit 2 ;; esac
done
want() { case " ${SUITES[*]} " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# One base for every port: the Worker, the no-secret Worker, their inspectors and the stand-ins (e2e/ports.mjs).
export E2E_PORT_BASE="${E2E_PORT_BASE:-${PORT:-8787}}"
# Room timers run this many times faster on the test Worker; suites read it too (e2e/ports.mjs) for their waits.
export E2E_TIME_SCALE="${E2E_TIME_SCALE:-5}"
# One time zone for the browsers and the suites' own API calls (#91: the Daily is the player's local date's). Calls
# made without a page send no zone and get UTC's date, so the browsers are on UTC too, as on CI.
export TZ=UTC
PORT=$E2E_PORT_BASE
NOSECRET_PORT=$((PORT + 3))
MAINT_PORT=$((PORT + 4))
POSTHOG_PORT=$((PORT + 9))
GOOGLE_PORT=$((PORT + 12))
URL="http://localhost:$PORT"
NOSECRET_URL="http://localhost:$NOSECRET_PORT"
MAINT_URL="http://localhost:$MAINT_PORT"
MAIN=0
for s in "${SUITES[@]}"; do case $s in nosecret | maintenance) ;; *) MAIN=1 ;; esac; done
# Every Worker this run needs: the main one, and the ones with their own settings.
workers() { [ $MAIN = 1 ] && echo "$PORT"; want nosecret && echo "$NOSECRET_PORT"; want maintenance && echo "$MAINT_PORT"; return 0; }

[ -n "${E2E_SKIP_BUILD:-}" ] || VITE_ADSENSE_CLIENT=off pnpm --filter web build
for p in $(workers); do
  if curl -sf "http://localhost:$p/api/health" >/dev/null 2>&1; then
    echo "Port $p is already serving something. Stop it or set E2E_PORT_BASE=..." >&2
    exit 1
  fi
done

TMP="$(mktemp -d)"
# Own process group so cleanup also stops wrangler's child processes (workerd).
# setsid is missing on macOS, so fall back to a plain background shell (cleanup then also pkills wrangler).
SETSID=$(command -v setsid || true)
WRANGLER="" NOSECRET="" MAINT=""
cleanup() {
  for pid_port in "$WRANGLER:$PORT" "$NOSECRET:$NOSECRET_PORT" "$MAINT:$MAINT_PORT"; do
    pid="${pid_port%%:*}" port="${pid_port##*:}"
    [ -n "$pid" ] || continue
    if [ -n "$SETSID" ]; then kill -- -"$pid" 2>/dev/null || true; else pkill -f "wrangler dev --port $port " 2>/dev/null || true; fi
  done
  rm -rf "$TMP"
}
trap cleanup EXIT

if [ $MAIN = 1 ]; then
  # A throwaway VAPID key pair per run, in a temp env file (wrangler logs env-file values as hidden, unlike --var).
  node --input-type=module -e '
const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const pub = Buffer.from(await crypto.subtle.exportKey("raw", k.publicKey)).toString("base64url");
console.log(`VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${(await crypto.subtle.exportKey("jwk", k.privateKey)).d}`);
' >"$TMP/vapid.env"
  # Daily/Solo progress tokens are HMAC-signed: a throwaway key per run (production sets the PROGRESS_SECRET secret).
  PROGRESS_SECRET="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
  # The schema, as the deploy creates it (already-applied migrations are skipped).
  (cd apps/server && npx wrangler d1 migrations apply DB --local >"$TMP/migrate.log" 2>&1) || { cat "$TMP/migrate.log" >&2; exit 1; }
  # TEST_TIME_SCALE divides every room timer; it exists only here, never in wrangler.jsonc.
  $SETSID bash -c "cd apps/server && exec npx wrangler dev --port $PORT --inspector-port $((PORT + 1003)) --env-file $TMP/vapid.env --var PUSH_ALLOW_HTTP:1 --var PROGRESS_SECRET:$PROGRESS_SECRET --var TEST_TIME_SCALE:$E2E_TIME_SCALE --var GOOGLE_CLIENT_ID:test-client --var GOOGLE_CLIENT_SECRET:test-secret --var GOOGLE_AUTH_URL:http://localhost:$GOOGLE_PORT/auth --var GOOGLE_TOKEN_URL:http://localhost:$GOOGLE_PORT/token --var POSTHOG_HOST:http://localhost:$POSTHOG_PORT --var POSTHOG_KEY:test" >"$TMP/wrangler.log" 2>&1 &
  WRANGLER=$!
fi
if want nosecret; then
  # Fail closed: a second Worker without PROGRESS_SECRET (own port, state, inspector; empty env file so a local
  # .dev.vars can't supply one). Daily/Solo guesses must answer 503.
  mkdir -p "$TMP/nosecret"
  : >"$TMP/nosecret/empty.env"
  (cd apps/server && npx wrangler d1 migrations apply DB --local --persist-to "$TMP/nosecret" >"$TMP/migrate-nosecret.log" 2>&1) || { cat "$TMP/migrate-nosecret.log" >&2; exit 1; }
  $SETSID bash -c "cd apps/server && exec npx wrangler dev --port $NOSECRET_PORT --inspector-port $((PORT + 1004)) --persist-to $TMP/nosecret --env-file $TMP/nosecret/empty.env" >"$TMP/wrangler-nosecret.log" 2>&1 &
  NOSECRET=$!
fi
if want maintenance; then
  # The maintenance switch (#93): a Worker with MAINTENANCE=writes (own port, state, inspector), and one player made
  # before it starts (no other process may touch its D1 once it runs, #77).
  mkdir -p "$TMP/maint"
  : >"$TMP/maint/empty.env"
  export MAINT_TOKEN="$(node -e 'console.log(require("crypto").randomBytes(16).toString("hex"))')"
  MAINT_HASH="$(node -e 'console.log(require("crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "$MAINT_TOKEN")"
  (cd apps/server && npx wrangler d1 migrations apply DB --local --persist-to "$TMP/maint" >"$TMP/migrate-maint.log" 2>&1 &&
    npx wrangler d1 execute DB --local --persist-to "$TMP/maint" --command "INSERT INTO players (id, account_id, friend_code, name, avatar, created_at, last_seen_at) VALUES (1, '01890000-0000-7000-8000-000000000001', 'MANTAB', 'Known', '🦊', 1, 1); INSERT INTO devices (token_hash, player_id, created_at) VALUES ('$MAINT_HASH', 1, 1);" >>"$TMP/migrate-maint.log" 2>&1) || { cat "$TMP/migrate-maint.log" >&2; exit 1; }
  $SETSID bash -c "cd apps/server && exec npx wrangler dev --port $MAINT_PORT --inspector-port $((PORT + 1005)) --persist-to $TMP/maint --env-file $TMP/maint/empty.env --var MAINTENANCE:writes --var PROGRESS_SECRET:$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')" >"$TMP/wrangler-maint.log" 2>&1 &
  MAINT=$!
fi
# Wait up to 60 s for each Worker; if one never answers, stop with its log.
for p in $(workers); do
  up=""
  for _ in $(seq 1 60); do curl -sf "http://localhost:$p/api/health" >/dev/null && up=1 && break; sleep 1; done
  if [ -z "$up" ]; then
    log="$TMP/wrangler.log"; [ "$p" = "$NOSECRET_PORT" ] && log="$TMP/wrangler-nosecret.log"; [ "$p" = "$MAINT_PORT" ] && log="$TMP/wrangler-maint.log"
    echo "The Worker on port $p didn't start within 60 s. Its log:" >&2
    tail -n 40 "$log" >&2
    exit 1
  fi
done

BROWSER_PATH="$(npm root -g)${NODE_PATH:+:$NODE_PATH}"
suite() {
  local shots="${SHOTS:+$SHOTS/$1}"
  case $1 in
    smoke) node apps/server/scripts/smoke.mjs "$URL" ;;
    ratelimit) node apps/server/scripts/ratelimit.mjs "$URL" ;;
    posthog | google | cheat | invites) node "e2e/$1.mjs" "$URL" ;;
    party | friends | account) NODE_PATH="$BROWSER_PATH" node "e2e/$1.mjs" "$URL" $shots ;;
    invites-ui-*) NODE_PATH="$BROWSER_PATH" PART="${1#invites-ui-}" node e2e/invites-ui.mjs "$URL" $shots ;;
    nosecret) node e2e/nosecret.mjs "$NOSECRET_URL" ;;
    maintenance) node e2e/maintenance.mjs "$MAINT_URL" ;;
  esac
}

FAILED=()
# Run suites at once; print each one's result and time, and its output if it failed.
run() {
  local pids=() names=() i
  for s in "$@"; do
    want "$s" || continue
    (
      start=$SECONDS
      if suite "$s" >"$TMP/$s.log" 2>&1; then echo "ok   $s ($((SECONDS - start)) s)"; else
        echo "FAIL $s ($((SECONDS - start)) s)"
        sed "s/^/  $s | /" "$TMP/$s.log"
        exit 1
      fi
    ) &
    pids+=($!) names+=("$s")
  done
  [ ${#pids[@]} -gt 0 ] || return 0
  for i in "${!pids[@]}"; do wait "${pids[$i]}" || FAILED+=("${names[$i]}"); done
}

START=$SECONDS
# One after another first: both stand in for PostHog and count every event the Worker sends.
run posthog
run google
# ratelimit spends budgets only of its own accounts and client IPs (#20), so it runs alongside the rest.
# No suite here may touch the Worker's D1 from a second process (wrangler d1 execute --local): while it does, the
# Worker's own D1 calls fail ("Failed to get session commit token") and other suites get 500s (#77).
run smoke cheat invites party friends account invites-ui-asks invites-ui-play nosecret maintenance ratelimit

# The Worker never answers 5xx in these suites (the no-secret Worker's 503s are in its own log): a 500 that a suite
# happened to tolerate, say on a background request, still fails the run.
LOG="$TMP/wrangler.log"
if [ -f "$LOG" ] && grep -qE "\] [A-Z]+ [^ ]+ 5[0-9]{2} " "$LOG"; then FAILED+=("worker-5xx"); fi

if [ ${#FAILED[@]} -gt 0 ]; then
  echo "E2E FAILED: ${FAILED[*]} ($((SECONDS - START)) s). Worker log: tail of $LOG follows." >&2
  if [ -f "$LOG" ]; then
    tail -n 40 "$LOG" >&2
    # The tail rarely reaches back to the cause: every 5xx and Worker error in the whole log, with its stack.
    echo "--- Every 5xx and Worker error in the log (PostHog stand-in noise left out):" >&2
    grep -v "posthog capture failed" "$LOG" | grep -E -A 12 "\] [A-Z]+ [^ ]+ 5[0-9]{2} |ERROR" | head -n 200 >&2 || true
  fi
  exit 1
fi
echo "E2E OK: ${SUITES[*]} ($((SECONDS - START)) s)"

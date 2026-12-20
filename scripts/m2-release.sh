#!/usr/bin/env bash
# M2 (#94): copy the live D1 into a new Asia-Pacific database, re-key it (migrations/0011), verify, switch the Worker.
# The live database ("initle") is only ever read (exported); it stays untouched as the rollback.
#
#   scripts/m2-release.sh prepare               before the release (no freeze): create the empty APAC database and
#                                               write its id into apps/server/wrangler.jsonc (commit it to the PR)
#   scripts/m2-release.sh release               the release itself, step by step, each one confirmed (runbook: PR #94)
#   scripts/m2-release.sh rehearse              copy the live database into a throwaway APAC one, prove a failed
#                                               assert rolls the whole migration back, migrate, verify; keeps it
#   scripts/m2-release.sh reset-apac            drop every table in the APAC database (keeps it and its id), so a
#                                               failed import or migration can be retried during the freeze
#   scripts/m2-release.sh rehearse-delete       delete the throwaway database
#
# Needs: wrangler logged in (npx wrangler login), sqlite3 >= 3.37 (STRICT, JSON), node, curl; gh for `release`.
# Every step prints its time. Nothing here writes to the live database or changes the live Worker by itself: the
# Worker steps (maintenance switch, merge) are done by the operator when the script asks.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
SERVER=$ROOT/apps/server
LIVE_DB=initle
APAC_DB=${APAC_DB:-initle-apac}
REHEARSAL_DB=initle-m2-rehearsal
SITE=${SITE:-https://initle.enry.ch}
PLACEHOLDER=00000000-0000-0000-0000-000000000000
WORK=$(mktemp -d)
CONFIG=$SERVER/.wrangler-m2.jsonc
cleanup() { rm -rf "$WORK" "$CONFIG"; }
trap cleanup EXIT

wr() { (cd "$SERVER" && npx wrangler "$@"); }
say() { printf '\n== %s\n' "$*"; }
# During the release, a failed copy is retried on the same database (reset-apac): no new id, commit or CI.
RETRY=""
die() { printf '\nSTOP: %s\n%s' "$*" "$RETRY" >&2; exit 1; }
confirm() {
  local answer
  read -r -p "$1 Type yes to go on: " answer
  [ "$answer" = yes ] || die "not confirmed"
}
T0=$SECONDS
step_start=0
start() { step_start=$SECONDS; say "$*"; }
took() { printf '   done in %ss (total %ss)\n' "$((SECONDS - step_start))" "$((SECONDS - T0))"; }

need_sqlite() {
  command -v sqlite3 >/dev/null || die "sqlite3 is missing"
  sqlite3 :memory: "CREATE TABLE t (a INTEGER) STRICT; SELECT json_array_length('[1]');" >/dev/null || die "sqlite3 is too old (needs STRICT and JSON: 3.37+)"
}

# A wrangler config naming only database $1 (id $2) with the repo's migrations, so `d1 migrations apply` records
# 0011 in that database's d1_migrations (the deploy's own `migrations apply` then finds nothing to do).
use_db() {
  cat >"$CONFIG" <<EOF
{ "name": "initle-m2-tooling", "d1_databases": [{ "binding": "DB", "database_name": "$1", "database_id": "$2", "migrations_dir": "migrations" }] }
EOF
}

db_id() { { wr d1 info "$1" --json 2>/dev/null || true; } | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).uuid??"")}catch{console.log("")}})'; }

# SQL on database $1 (remote), JSON rows out.
# A failed API call (it happens) is tried again, up to 3 times; then the error stops the script.
remote_json() {
  local out try
  for try in 1 2 3; do
    out=$(wr d1 execute DB --remote -c "$CONFIG" --json --command "$1" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const r=JSON.parse(s)[0].results;if(!Array.isArray(r))throw 0;console.log(JSON.stringify(r))}catch{process.exit(1)}})') && { echo "$out"; return 0; }
    sleep 2
  done
  die "query failed 3 times: $1"
}
# One row's values joined by |.
remote_row() { remote_json "$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s)[0]??{};console.log(Object.values(r).join("|"))})'; }

# The same numbers, before (old schema) and after (new): rows per table, attempts, outcomes, settings.
OLD_COUNTS="SELECT (SELECT COUNT(*) FROM players) c1, (SELECT COUNT(*) FROM player_tokens) c2, (SELECT COUNT(*) FROM identities) c3,
  (SELECT COUNT(*) FROM friends) c4, (SELECT COUNT(*) FROM daily_results) c5, (SELECT COUNT(*) FROM push_subscriptions) c6,
  (SELECT COUNT(*) FROM room_invites) c7, (SELECT COUNT(*) FROM games) c8, (SELECT COUNT(*) FROM packs) c9, (SELECT COUNT(*) FROM puzzles) c10,
  (SELECT COALESCE(SUM(guesses), 0) FROM daily_results) c11, (SELECT COUNT(*) FROM daily_results WHERE done = 1 AND solved = 1) c12,
  (SELECT COUNT(*) FROM daily_results WHERE done = 1 AND solved = 0) c13, (SELECT COUNT(*) FROM players WHERE hidden = 0) c14,
  (SELECT COUNT(*) FROM players WHERE last_solved_day > 0) c15, (SELECT COALESCE(SUM(cur_streak), 0) || '/' || COALESCE(SUM(best_streak), 0) FROM players) c16"
NEW_COUNTS="SELECT (SELECT COUNT(*) FROM players) c1, (SELECT COUNT(*) FROM devices) c2, (SELECT COUNT(*) FROM identities) c3,
  (SELECT COUNT(*) FROM friends) c4, (SELECT COUNT(*) FROM daily_results) c5, (SELECT COUNT(*) FROM push_subscriptions) c6,
  (SELECT COUNT(*) FROM room_invites) c7, (SELECT COUNT(*) FROM games) c8, (SELECT COUNT(*) FROM packs) c9, (SELECT COUNT(*) FROM puzzles) c10,
  (SELECT COALESCE(SUM(json_array_length(attempts)), 0) FROM daily_results) c11, (SELECT COUNT(solved_at) FROM daily_results) c12,
  (SELECT COUNT(failed_at) FROM daily_results) c13, (SELECT COUNT(*) FROM players WHERE show_on_leaderboard = 1) c14,
  (SELECT COUNT(last_solved_puzzle_id) FROM players) c15, (SELECT COALESCE(SUM(cur_streak), 0) || '/' || COALESCE(SUM(best_streak), 0) FROM players) c16"
COUNT_NAMES="players devices identities friends daily_results push_subscriptions room_invites games packs puzzles attempts solved failed shown last_solved streaks"
# The global board's query (src/social.ts readBoards): it must walk the daily_results_rank index, with no sort step.
BOARD_PLAN="EXPLAIN QUERY PLAN SELECT p.friend_code FROM daily_results r JOIN players p ON p.id = r.player_id
  WHERE r.puzzle_id = 'idioms-1' AND COALESCE(r.solved_at, r.failed_at) IS NOT NULL AND p.show_on_leaderboard = 1
  ORDER BY r.solved_at IS NULL, json_array_length(r.attempts), COALESCE(r.solved_at, r.failed_at) - r.started_at LIMIT 50"
TABLES="content_version daily_results devices friends games identities packs players push_subscriptions puzzles room_invites"

print_counts() { paste -d' ' <(tr ' ' '\n' <<<"$COUNT_NAMES") <(tr '|' '\n' <<<"$1") | column -t | sed 's/^/   /'; }

# Export the live database (read-only) and rehearse the migration on a local copy of it: the asserts must pass here
# before anything remote is touched. Leaves $WORK/live.sql, $WORK/old.db (as exported) and $WORK/new.db (migrated).
export_live() {
  start "Export the live database ($LIVE_DB, read-only)"
  wr d1 export "$LIVE_DB" --remote --output "$WORK/live.sql" >/dev/null
  printf '   %s statements, %s bytes\n' "$(grep -c '' "$WORK/live.sql")" "$(wc -c <"$WORK/live.sql" | tr -d ' ')"
  took
  start "Migrate a local copy first (sqlite3): the asserts must pass before anything remote"
  sqlite3 "$WORK/old.db" <"$WORK/live.sql"
  cp "$WORK/old.db" "$WORK/new.db"
  for f in "$SERVER"/migrations/*.sql; do
    applied=$(sqlite3 "$WORK/old.db" "SELECT COUNT(*) FROM d1_migrations WHERE name = '$(basename "$f")'")
    [ "$applied" = 1 ] || { echo "   applying $(basename "$f")"; sqlite3 -bail "$WORK/new.db" "PRAGMA foreign_keys = ON;" ".read $f" || die "$(basename "$f") failed on the local copy (nothing remote was touched)"; }
  done
  [ -z "$(sqlite3 "$WORK/new.db" 'PRAGMA foreign_key_check')" ] || die "foreign_key_check is not empty on the local copy"
  OLD=$(sqlite3 "$WORK/old.db" "$OLD_COUNTS")
  [ "$OLD" = "$(sqlite3 "$WORK/new.db" "$NEW_COUNTS")" ] || die "counts differ on the local copy"
  echo "   counts (live = local migrated copy):"
  print_counts "$OLD"
  took
}

# Import the export into the empty remote database $1 (id $2).
import_into() {
  use_db "$1" "$2"
  [ "$(remote_row "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'")" = 0 ] || die "$1 is not empty"
  start "Import into $1"
  CI=1 wr d1 execute DB --remote -c "$CONFIG" --file "$WORK/live.sql" >"$WORK/import.log" 2>&1 || { cat "$WORK/import.log" >&2; die "import into $1 failed"; }
  [ "$(remote_row "$OLD_COUNTS")" = "$OLD" ] || die "$1 doesn't hold what was exported"
  took
}

migrate() {
  start "Apply migrations/0011 to $1"
  CI=1 wr d1 migrations apply DB --remote -c "$CONFIG" >"$WORK/migrate.log" 2>&1 || { cat "$WORK/migrate.log" >&2; die "the migration failed: $1 is as imported (the whole file rolled back)"; }
  took
}

verify() {
  start "Verify $1"
  local fk new tables plan
  fk=$(remote_json "PRAGMA foreign_key_check")
  [ "$fk" = "[]" ] || die "foreign_key_check: $fk"
  echo "   foreign_key_check: empty"
  new=$(remote_row "$NEW_COUNTS")
  [ "$new" = "$OLD" ] || { print_counts "$new"; die "counts differ from the live database"; }
  echo "   counts equal the live database's (above)"
  tables=$(remote_json "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations' ORDER BY name" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).map(r=>r.name).join(" ")))')
  [ "$tables" = "$TABLES" ] || die "tables: $tables"
  echo "   tables: $tables"
  [ "$(remote_row "SELECT COUNT(*) FROM d1_migrations WHERE name = '0011_rekey_players.sql'")" = 1 ] || die "0011 isn't recorded in d1_migrations"
  plan=$(remote_json "$BOARD_PLAN" 2>/dev/null || true)
  [ -n "$plan" ] && [ "$plan" != "null" ] || plan=$(sqlite3 "$WORK/new.db" "$BOARD_PLAN")
  echo "   board query plan: $plan"
  grep -q "daily_results_rank" <<<"$plan" || die "the board doesn't use daily_results_rank"
  ! grep -qi "TEMP B-TREE" <<<"$plan" || die "the board sorts instead of reading the index in order"
  took
}

case "${1:-}" in
  prepare)
    need_sqlite
    id=$(db_id "$APAC_DB")
    if [ -z "$id" ]; then
      confirm "Create the empty database $APAC_DB in Asia-Pacific (no player impact)?"
      wr d1 create "$APAC_DB" --location apac >/dev/null
      id=$(db_id "$APAC_DB")
    fi
    [ -n "$id" ] || die "couldn't read $APAC_DB's id"
    sed -i.bak "s/\"database_id\": \"$PLACEHOLDER\"/\"database_id\": \"$id\"/" "$SERVER/wrangler.jsonc" && rm -f "$SERVER/wrangler.jsonc.bak"
    grep -q "$id" "$SERVER/wrangler.jsonc" || die "wrangler.jsonc doesn't name $id"
    echo "$APAC_DB is $id; apps/server/wrangler.jsonc names it. Commit and push that to the PR branch, and let CI pass."
    echo "Also check the dashboard deploy command applies migrations by binding: ... d1 migrations apply DB --remote ..."
    ;;

  release)
    need_sqlite
    command -v gh >/dev/null || die "gh is missing"
    id=$(db_id "$APAC_DB")
    [ -n "$id" ] || die "$APAC_DB doesn't exist: run prepare first"
    grep -q "\"database_id\": \"$id\"" "$SERVER/wrangler.jsonc" || die "apps/server/wrangler.jsonc doesn't name $APAC_DB ($id): run prepare and push"
    PR=${PR:-$(gh pr list --head 94-feat-m2-rekey-apac --json number -q '.[0].number')}
    [ -n "$PR" ] || die "no PR for 94-feat-m2-rekey-apac"
    [ "$(gh pr view "$PR" --json headRefOid -q .headRefOid)" = "$(git rev-parse HEAD)" ] || die "this checkout isn't the PR's head commit"
    gh pr checks "$PR" >/dev/null || die "PR #$PR's checks aren't green"

    confirm "1. The owner approved this moment (off-peak, not near 00:00 or 18:00 UTC)?"
    say "2. Pause writes: dashboard → Workers & Pages → initle → Settings → Variables and Secrets → MAINTENANCE (Text) = writes → Deploy."
    echo "   (Not wrangler: a deploy from here would ship this branch. Once this PR is live, keep_vars keeps the value across deploys.)"
    confirm "   Done?"
    until [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SITE/api/daily/guess")" = 503 ]; do echo "   writes still answer: waiting"; sleep 5; done
    echo "   writes answer 503. Freeze starts now."
    FREEZE=$SECONDS
    start "3. Let requests in flight finish"
    sleep 60
    took
    wr d1 time-travel info "$LIVE_DB" | sed 's/^/   /' || true

    RETRY="Writes stay paused and $LIVE_DB is untouched. Retry on the same database: $0 reset-apac, then $0 release
(the 503 check passes at once). Or give up: set MAINTENANCE back to \"\" in the dashboard (nothing else changed).
"
    export_live
    import_into "$APAC_DB" "$id"
    migrate "$APAC_DB"
    verify "$APAC_DB"
    RETRY=""

    say "6. Switch the Worker: merge PR #$PR (Workers Builds deploys with the APAC binding)."
    echo "   Manual alternative: git checkout <merge commit> && pnpm install && pnpm build && cd apps/server && npx wrangler deploy"
    confirm "   Merge now?"
    # The PR stays a draft until this moment, so nothing merges it early (CI's D1 guard also runs once it's ready).
    gh pr ready "$PR"
    gh pr merge "$PR" --squash
    start "   Waiting for the new Worker (its responses carry x-d1-bookmark)"
    until curl -s -D - -o /dev/null -H "x-initle-token: $(openssl rand -hex 16)" "$SITE/api/daily" | grep -qi '^x-d1-bookmark:'; do sleep 10; done
    took

    start "7. Smoke checks (reads; writes are still paused)"
    curl -sf "$SITE/api/health" | sed 's/^/   health: /'
    curl -sf "$SITE/api/daily" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s);console.log(`   daily: day ${d.day}, ${d.wordCount} words`)})'
    curl -sf "$SITE/api/leaderboard" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s);console.log(`   leaderboard: day ${d.day}, ${d.total} finished, ${d.streaks.length} streaks`)})'
    [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SITE/api/daily/guess")" = 503 ] || die "writes are no longer paused"
    took

    say "8. Resume writes: dashboard → initle → Settings → Variables and Secrets → MAINTENANCE = \"\" (or delete it) → Deploy."
    confirm "   Done?"
    until [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SITE/api/daily/guess")" != 503 ]; do echo "   writes still paused: waiting"; sleep 5; done
    echo "   Writes are back. Freeze lasted $((SECONDS - FREEZE))s. Play today's Daily once on the site to check a write."

    start "9. Turn on read replication for $APAC_DB"
    # Best effort: the release is done either way (the Sessions API works without replicas); on any failure, say how.
    account=$(wr whoami --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).accounts?.[0]?.id??"")}catch{console.log("")}})' || true)
    mode=""
    if [ -n "$account" ]; then
      mode=$(curl -s -X PUT "https://api.cloudflare.com/client/v4/accounts/$account/d1/database/$id" \
        -H "Authorization: Bearer $(wr auth token 2>/dev/null | tail -n 1)" -H "content-type: application/json" \
        -d '{"read_replication":{"mode":"auto"}}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).result?.read_replication?.mode??"")}catch{console.log("")}})' || true)
    fi
    if [ "$mode" = auto ]; then
      echo "   read_replication: auto"
    else
      echo "   Couldn't turn it on from here. In the dashboard: Storage & Databases → D1 → $APAC_DB → Settings →"
      echo "   Read replication → Enable. Then check: npx wrangler d1 info $APAC_DB (read_replication.mode is \"auto\")."
    fi
    took
    say "Released in $((SECONDS - T0))s. Keep $LIVE_DB untouched until M3 (#95): it is the rollback."
    ;;

  rehearse)
    need_sqlite
    [ -z "$(db_id "$REHEARSAL_DB")" ] || die "$REHEARSAL_DB exists: rehearse-delete it first"
    export_live
    start "Create $REHEARSAL_DB in Asia-Pacific"
    wr d1 create "$REHEARSAL_DB" --location apac >/dev/null
    id=$(db_id "$REHEARSAL_DB")
    wr d1 info "$REHEARSAL_DB" --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log("   primary in", JSON.parse(s).running_in_region))'
    took
    import_into "$REHEARSAL_DB" "$id"

    start "A deliberately broken assert must roll the whole migration back"
    cp -R "$SERVER/migrations" "$WORK/broken"
    sed -i.bak 's/(SELECT COUNT(\*) FROM friends_new) = (SELECT COUNT(\*) FROM friends),/(SELECT COUNT(*) FROM friends_new) = (SELECT COUNT(*) FROM friends) + 1,/' "$WORK/broken/0011_rekey_players.sql"
    ! cmp -s "$WORK/broken/0011_rekey_players.sql" "$SERVER/migrations/0011_rekey_players.sql" || die "couldn't break the assert"
    cat >"$CONFIG" <<EOF
{ "name": "initle-m2-tooling", "d1_databases": [{ "binding": "DB", "database_name": "$REHEARSAL_DB", "database_id": "$id", "migrations_dir": "$WORK/broken" }] }
EOF
    if CI=1 wr d1 migrations apply DB --remote -c "$CONFIG" >"$WORK/broken.log" 2>&1; then die "the broken migration applied"; fi
    grep -o "CHECK constraint failed: [a-z_]* = 1" "$WORK/broken.log" | head -1 | sed 's/^/   aborted: /'
    use_db "$REHEARSAL_DB" "$id"
    [ "$(remote_row "$OLD_COUNTS")" = "$OLD" ] || die "the failed run left changes behind"
    [ "$(remote_row "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND (name GLOB '*_new' OR name IN ('devices', 'm2_asserts'))")" = 0 ] || die "the failed run left tables behind"
    [ "$(remote_row "SELECT COUNT(*) FROM d1_migrations WHERE name = '0011_rekey_players.sql'")" = 0 ] || die "the failed run was recorded"
    echo "   $REHEARSAL_DB is exactly as imported: old tables and counts, no new tables, 0011 not recorded"
    took

    migrate "$REHEARSAL_DB"
    verify "$REHEARSAL_DB"
    say "Rehearsal OK in $((SECONDS - T0))s. $REHEARSAL_DB ($id) is kept for e2e; delete it with: $0 rehearse-delete"
    ;;

  reset-apac)
    id=$(db_id "$APAC_DB")
    [ -n "$id" ] || die "$APAC_DB doesn't exist"
    use_db "$APAC_DB" "$id"
    tables=$(remote_json "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).map(r=>r.name).join(" ")))')
    [ -n "$tables" ] || { echo "$APAC_DB ($id) is already empty"; exit 0; }
    # Only ever the APAC copy: the Worker isn't bound to it until the PR merges.
    [ "$APAC_DB" != "$LIVE_DB" ] || die "refusing to reset the live database"
    echo "$APAC_DB ($id) holds: $tables"
    confirm "Drop every table in $APAC_DB (it keeps its id; $LIVE_DB is not touched)?"
    start "Reset $APAC_DB"
    # Children before parents (a dropped table's foreign keys still name its parent), in one batch.
    order=$(remote_json "SELECT m.name AS t, f.\"table\" AS p FROM sqlite_master m LEFT JOIN pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND m.name NOT LIKE '_cf_%' AND m.name NOT LIKE 'sqlite_%'" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  const rows=JSON.parse(s), left=new Set(rows.map(r=>r.t)), out=[];
  while(left.size){
    const free=[...left].filter(t=>!rows.some(r=>r.p===t&&r.t!==t&&left.has(r.t)));
    if(!free.length){out.push(...left);break}
    for(const t of free){out.push(t);left.delete(t)}
  }
  console.log(out.join(" "));
})')
    sql="PRAGMA defer_foreign_keys = true;"
    for t in $order; do sql="$sql DROP TABLE IF EXISTS \"$t\";"; done
    wr d1 execute DB --remote -c "$CONFIG" --command "$sql" >"$WORK/reset.log" 2>&1 || { cat "$WORK/reset.log" >&2; die "reset failed"; }
    [ "$(remote_row "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'")" = 0 ] || die "$APAC_DB still has tables"
    echo "   $APAC_DB is empty: run $0 release again"
    took
    ;;

  rehearse-delete)
    [ -n "$(db_id "$REHEARSAL_DB")" ] || { echo "$REHEARSAL_DB doesn't exist"; exit 0; }
    start "Delete $REHEARSAL_DB"
    wr d1 delete "$REHEARSAL_DB" -y >/dev/null
    took
    ;;

  *)
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac

// Accounts (#44): players made before account_id existed get one on the Worker's first cold start.
// `seed <state dir>`: before the Worker starts, writes an old-schema players table (no account_id) with more rows
// than one backfill batch into that local D1. `check <baseUrl> <state dir>`: after it starts, makes the Worker
// run its schema step, then checks every row has a unique UUIDv7 account_id.
// Usage: node e2e/backfill.mjs seed DIR, start `wrangler dev --persist-to DIR`, then node e2e/backfill.mjs check URL DIR
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [mode, ...args] = process.argv.slice(2);
const SEEDED = 1203; // more than two batches of 500
const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fail = (msg) => {
  console.error(`BACKFILL E2E FAILED: ${msg}`);
  process.exit(1);
};
const server = fileURLToPath(new URL("../apps/server/", import.meta.url));
const d1 = (state, ...opts) =>
  JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--json", ...opts], { cwd: server, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));

if (mode === "seed") {
  const [state] = args;
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = (i) => "Z" + [0, 1, 2, 3, 4].map((k) => A[Math.floor(i / 32 ** k) % 32]).join("");
  const rows = Array.from({ length: SEEDED }, (_, i) => `('${code(i)}', 'Old ${i}', '🦊', 0, 0, 0, 0, 1, 1)`);
  // The players table as migrations/0002_social.sql created it before #44.
  const sql = `CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, cur_streak INTEGER NOT NULL DEFAULT 0, best_streak INTEGER NOT NULL DEFAULT 0, last_solved_day INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
INSERT INTO players (id, name, avatar, hidden, cur_streak, best_streak, last_solved_day, created_at, last_seen) VALUES ${rows.join(",\n")};
`;
  const file = join(state, "seed.sql");
  writeFileSync(file, sql);
  d1(state, "--file", file);
  console.log(`seeded ${SEEDED} old players`);
} else if (mode === "check") {
  const [base, state] = args;
  // Any route that touches D1 runs the schema step (and so the backfill) first.
  const res = await fetch(`${base}/api/leaderboard`);
  if (!res.ok) fail(`leaderboard ${res.status}`);
  const rows = d1(state, "--command", "SELECT id, account_id FROM players")[0].results;
  if (rows.length < SEEDED) fail(`only ${rows.length} players`);
  const bad = rows.filter((r) => !V7.test(r.account_id ?? ""));
  if (bad.length) fail(`${bad.length} players without a valid account_id, e.g. ${JSON.stringify(bad[0])}`);
  if (new Set(rows.map((r) => r.account_id)).size !== rows.length) fail("duplicate account_id");
  console.log(`BACKFILL OK (${rows.length} players)`);
} else fail(`unknown mode ${mode}`);

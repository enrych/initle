// Migration 0032 drops the game before 2.0 (#156) from a database the size of production's when it ships: 120,567
// puzzles, 109 players with the old streak columns set (6 pointing at a puzzle), and a few rows in each other old
// table. It must keep every player and what 2.0 reads, and stay cheap: D1 caps the CPU of the request that applies it.
// The rows written and the time are printed for the PR.
import { type D1Migration, applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

const migrationDb = (env as unknown as { MIGRATION_DB: D1Database }).MIGRATION_DB;
const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const DROP_MIGRATION = "0032_drop_old_game.sql";

const PUZZLES = 120_567;
const PLAYERS = 109;
const PLAYERS_ON_A_PUZZLE = 6;
/** Each of the 9 players columns dropped rewrites every player (D1 counts under two rows each); the tables go without a row-by-row delete. */
const ROWS_WRITTEN_MAX = 9 * PLAYERS * 2;

const OLD_TABLES = ["daily_results", "feedback", "job_cursors", "packs", "puzzles", "room_invites", "solo_progress"];
const PLAYER_COLUMNS = ["id", "account_id", "friend_code", "name", "time_zone", "created_at", "last_seen_at"];

const all = async <T>(query: string) => (await migrationDb.prepare(query).all<T>()).results;
const namesOf = (rows: { name: string }[]) => rows.map((row) => row.name);
const seq = (n: number) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n})`;
const puzzleOf = (i: string) => `'quotes-' || (100000 + ${i})`;

/** What 2.0 keeps of the players: the same before and after. */
const keptRows = async () => ({
  players: await all(`SELECT ${PLAYER_COLUMNS.join(", ")} FROM players ORDER BY id`),
  devices: await all("SELECT token_hash, player_id FROM devices ORDER BY token_hash"),
  friends: await all("SELECT player_id, friend_id FROM friends ORDER BY 1, 2"),
});

let before: Awaited<ReturnType<typeof keptRows>>;
let cost: { rowsWritten: number; ms: number };

beforeAll(async () => {
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name < DROP_MIGRATION));
  const seeded = (await all<{ n: number }>("SELECT COUNT(*) AS n FROM puzzles"))[0]!.n;
  await migrationDb.batch(
    [
      `${seq(PUZZLES - seeded)} INSERT INTO puzzles (id, pack_id, answer, hint) SELECT ${puzzleOf("i")}, 'quotes', 'Some Answer ' || i, 'A hint' FROM n`,
      `${seq(PLAYERS)} INSERT INTO players (account_id, friend_code, name, avatar, cur_streak, best_streak, last_solved_puzzle_id, time_zone, created_at, last_seen_at, last_solved_date, streak_reminded_at)
       SELECT printf('01890000-0000-7000-8000-%012d', i), 'QBC' || char(65 + (i / 64) % 8) || char(65 + (i / 8) % 8) || char(65 + i % 8), 'Player ' || i, 'fox', i % 5, i % 9,
         CASE WHEN i <= ${PLAYERS_ON_A_PUZZLE} THEN ${puzzleOf("i")} END, 'Europe/London', i, i, '2026-12-30', i FROM n`,
      `${seq(48)} INSERT INTO daily_results (player_id, puzzle_id, daily_date, started_at, solved_at) SELECT i, ${puzzleOf("i")}, '2026-12-' || printf('%02d', 1 + i % 28), 1, 2 FROM n`,
      `${seq(5)} INSERT INTO solo_progress (player_id, pack_id, cycle, cycle_size, position, played, updated_at) SELECT i, (SELECT id FROM packs WHERE sort_order = i), 0, 10, 1, 1, 1 FROM n`,
      `${seq(110)} INSERT INTO devices (token_hash, player_id, created_at) SELECT printf('%064d', i), 1 + i % ${PLAYERS}, 0 FROM n`,
      "INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, created_at) VALUES ('0123456789abcdef0001', 'BCDF', 1, 2, 1)",
      "INSERT INTO feedback (player_id, kind, message, page, app_version, os, browser, created_at) VALUES (1, 'idea', 'More names', '/', '1', 'iOS', 'Safari', 1)",
      "INSERT INTO friends (player_id, friend_id, created_at) VALUES (1, 2, 1), (2, 1, 1)",
    ].map((query) => migrationDb.prepare(query)),
  );
  before = await keptRows();

  const [drop] = migrations.filter((migration) => migration.name === DROP_MIGRATION);
  const start = performance.now();
  const results = await migrationDb.batch(drop!.queries.map((query) => migrationDb.prepare(query)));
  cost = { rowsWritten: results.reduce((sum, result) => sum + result.meta.rows_written, 0), ms: performance.now() - start };
  console.log(`0032 at production size: ${results.length} statements, ${cost.rowsWritten} rows written, ${cost.ms.toFixed(0)} ms`);
}, 120_000);

describe("migration 0032 at production size", () => {
  it("starts from production's counts", async () => {
    expect(before.players).toHaveLength(PLAYERS);
  });

  it("drops the old game's tables, with their indexes and triggers", async () => {
    const left = await all<{ name: string }>(`SELECT name FROM sqlite_master WHERE tbl_name IN (${OLD_TABLES.map((t) => `'${t}'`).join(", ")})`);
    expect(left).toEqual([]);
  });

  it("drops the old players columns, indexes and triggers, and keeps account_id permanent", async () => {
    expect(namesOf(await all("SELECT name FROM pragma_table_info('players') ORDER BY cid"))).toEqual(PLAYER_COLUMNS);
    expect(namesOf(await all("SELECT name FROM sqlite_master WHERE tbl_name = 'players' AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY name"))).toEqual([
      "players_account_id_permanent",
    ]);
    await expect(migrationDb.prepare("UPDATE players SET account_id = '01890000-0000-7000-8000-00000000abcd' WHERE id = 1").run()).rejects.toThrow(/permanent/);
  });

  it("keeps every player, their devices and friends, with no broken foreign key", async () => {
    expect(await keptRows()).toEqual(before);
    expect(await all("PRAGMA foreign_key_check")).toEqual([]);
  });

  it("writes only the players it rewrites, never a row per puzzle", () => {
    expect(cost.rowsWritten).toBeLessThanOrEqual(ROWS_WRITTEN_MAX);
  });
});

// #107: old Daily games keep their attempt count, outcome and times; the guesses typed go.
import { dayDate, dayNumber } from "@initle/core";
import { describe, expect, it } from "vitest";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import { alias, and, dailyResults, eq } from "@initle/db";
import { advanceCursor, CHUNK, compactAfterDays, compactChunk, compactDailyResults, MAX_CHUNKS } from "../src/daily/compact";
import { finished, RANK } from "../src/daily/ranking";
import { dailyStatsQuery, toDailyStats } from "../src/daily/stats";
import { addFriend } from "../src/players/friends";
import { count, countingDb, dailyItem, db, explain, makePlayer, orm, setStreak, sqlOf } from "./helpers";

const DAY_MS = 86_400_000;
const NOW = Date.now();
const TODAY = dayNumber(NOW);
const OLD = TODAY - 40;
const RECENT = TODAY - 3;

const att = (...found: number[]) => found.map((n, i) => ({ guess: `guess ${i} with some words`, newlyLocked: n }));
type Game = { attempts: ReturnType<typeof att>; started: number; solved?: boolean; done?: boolean; ms?: number };

async function put(playerId: number, day: number, g: Game) {
  const end = g.done === false ? null : g.started + (g.ms ?? 60_000);
  await db
    .prepare("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at, solved_at, failed_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(playerId, (await dailyItem(day)).id, JSON.stringify(g.attempts), g.started, g.solved ? end : null, g.solved ? null : end)
    .run();
}

const rows = async () =>
  (await db.prepare("SELECT rowid, player_id, puzzle_id, attempts, started_at, solved_at, failed_at FROM daily_results ORDER BY rowid").all<Record<string, unknown>>()).results;
const cursor = async () => (await db.prepare("SELECT value FROM job_cursors WHERE name = 'compact_daily_results'").first<{ value: number }>())!.value;

/** Everything the boards, histogram and streaks show for `day`, as `me` sees it, read fresh. */
async function views(day: number, me: Awaited<ReturnType<typeof makePlayer>>["player"]) {
  forgetBoards();
  const date = dayDate(day);
  const stats = toDailyStats(await dailyStatsQuery(orm, date));
  const streaks = (await db.prepare("SELECT id, cur_streak, best_streak, last_solved_puzzle_id FROM players ORDER BY id").all()).results;
  return { global: await globalBoard(db, day, me, NOW), friends: await friendsBoard(db, me, date, NOW), stats, streaks };
}

/** A fresh table: these tests own daily_results and the cursor. */
async function reset() {
  await db.batch([db.prepare("DELETE FROM daily_results"), db.prepare("UPDATE job_cursors SET value = 0")]);
}

describe("compacting old Daily games (#107)", () => {
  it("keeps boards, histogram, streaks and friends identical, and touches only games older than N days", async () => {
    await reset();
    const a = await makePlayer("Ann");
    const b = await makePlayer("Bob");
    const c = await makePlayer("Cy");
    const d = await makePlayer("Di", { hidden: true });
    await addFriend(db, a.player, b.player.friend_code);
    await addFriend(db, a.player, c.player.friend_code);
    const old = NOW - 40 * DAY_MS;
    const recent = NOW - 3 * DAY_MS;
    // Old day: solved in 1, 3 and 3 (a tie broken by time), failed, and one left unfinished.
    await put(a.player.id, OLD, { attempts: att(2, 0, 3), started: old, solved: true, ms: 90_000 });
    await put(b.player.id, OLD, { attempts: att(1, 1, 3), started: old + 1, solved: true, ms: 30_000 });
    await put(c.player.id, OLD, { attempts: att(5), started: old + 2, solved: true });
    await put(d.player.id, OLD, { attempts: att(0, 0, 1, 0, 0), started: old + 3, solved: false });
    await put(a.player.id, OLD - 1, { attempts: att(1, 0), started: old - DAY_MS, done: false });
    await put(b.player.id, OLD - 1, { attempts: [], started: old - DAY_MS + 1, done: false });
    // Recent day: within N days, must stay as is.
    await put(a.player.id, RECENT, { attempts: att(1, 4), started: recent, solved: true });
    await put(b.player.id, RECENT, { attempts: att(0, 0, 0, 0, 0), started: recent + 1, solved: false });
    await setStreak(a.player.id, 3, 7, RECENT);
    await setStreak(b.player.id, 0, 2, OLD);

    const before = { old: await views(OLD, a.player), recent: await views(RECENT, a.player), rows: await rows() };
    expect(before.old.global.top.map((r) => [r.name, r.today.guesses, r.today.solved])).toEqual([["Cy", 1, true], ["Bob", 3, true], ["Ann", 3, true]]);

    expect(await compactDailyResults(db, NOW, 30)).toBe(5); // the 4 old games + the unfinished one ('[]' has nothing to drop)
    const after = await rows();
    expect({ old: await views(OLD, a.player), recent: await views(RECENT, a.player) }).toEqual({ old: before.old, recent: before.recent });

    const oldCutoff = NOW - 30 * DAY_MS;
    for (const [i, r] of after.entries()) {
      const was = before.rows[i]!;
      // Only attempts change, and only on old rows: to the words each attempt found, same length.
      expect({ ...r, attempts: null }).toEqual({ ...was, attempts: null });
      const attempts = JSON.parse(was.attempts as string) as { newlyLocked: number }[];
      if ((was.started_at as number) < oldCutoff) expect(JSON.parse(r.attempts as string)).toEqual(attempts.map((x) => x.newlyLocked));
      else expect(r.attempts).toBe(was.attempts);
    }
    // The cursor stops before the first game that isn't old enough.
    expect(await cursor()).toBe(after.find((r) => (r.started_at as number) >= oldCutoff)!.rowid as number - 1);
  });

  it("is idempotent: a second run writes nothing and leaves the cursor", async () => {
    await reset();
    const a = await makePlayer();
    await put(a.player.id, OLD, { attempts: att(1, 2), started: NOW - 40 * DAY_MS, solved: true });
    await put(a.player.id, RECENT, { attempts: att(3), started: NOW - 3 * DAY_MS, solved: true });
    expect(await compactDailyResults(db, NOW, 30)).toBe(1);
    const once = { rows: await rows(), cursor: await cursor() };
    expect(await compactDailyResults(db, NOW, 30)).toBe(0);
    // Even re-walked from the start (a cursor reset, say), compacted rows aren't written again.
    await db.prepare("UPDATE job_cursors SET value = 0").run();
    expect(await compactDailyResults(db, NOW, 30)).toBe(0);
    expect({ rows: await rows(), cursor: await cursor() }).toEqual(once);
    // When the recent game ages past N days, the next run picks it up.
    expect(await compactDailyResults(db, NOW + 30 * DAY_MS, 30)).toBe(1);
    expect((await rows()).map((r) => r.attempts)).toEqual(["[1,2]", "[3]"]);
  });

  it("works in bounded chunks from the cursor: at most chunks × chunk rows a run, 1 + chunks D1 trips", async () => {
    await reset();
    const players = await Promise.all(Array.from({ length: 7 }, (_, i) => makePlayer(`P${i}`)));
    for (const [i, p] of players.entries()) await put(p.player.id, OLD, { attempts: att(1, 1), started: NOW - 40 * DAY_MS + i, solved: true });
    const { db: counted, trips } = countingDb(db);
    expect(await compactDailyResults(counted, NOW, 30, { chunks: 2, chunk: 3 })).toBe(6);
    expect(trips.n).toBe(3);
    expect((await rows()).map((r) => r.attempts)).toEqual([...Array(6).fill("[1,1]"), JSON.stringify(att(1, 1))]);
    expect(await compactDailyResults(db, NOW, 30, { chunks: 2, chunk: 3 })).toBe(1);
  });

  it("stays inside the Free plan's 100k D1 writes a day: ≤ 500 rows a run, ~2 writes each, and stops when nothing is left", async () => {
    await reset();
    // 750 old games: 3 players × 250 puzzles, in started_at order.
    const players = await Promise.all([makePlayer("A"), makePlayer("B"), makePlayer("C")]);
    await db
      .prepare(
        `INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at, solved_at)
         SELECT p.value, z.id, '[{"guess":"a bird in the hand","newlyLocked":2},{"guess":"is worth two","newlyLocked":3}]', ?1 + ROW_NUMBER() OVER (), ?1 + 100000
           FROM json_each(?2) p, (SELECT id FROM puzzles ORDER BY id LIMIT 250) z`,
      )
      .bind(NOW - 40 * DAY_MS, JSON.stringify(players.map((p) => p.player.id)))
      .run();
    const run = async () => {
      const { db: counted, trips } = countingDb(db);
      return { rows: await compactDailyResults(counted, NOW, 30), trips: trips.n };
    };
    expect(await run()).toEqual({ rows: 500, trips: 1 + MAX_CHUNKS }); // the cap, with more left
    expect(await run()).toEqual({ rows: 250, trips: 1 + 3 + 1 }); // the rest, then one empty chunk ends it
    expect(await run()).toEqual({ rows: 0, trips: 2 });
    expect(await count("daily_results", "json_type(attempts, '$[0]') = 'object'")).toBe(0);
    // A day of hourly runs: 24 × 500 rows, each written to the table and daily_results_rank only.
    await reset();
    await put(players[0]!.player.id, OLD, { attempts: att(1, 1), started: NOW - 40 * DAY_MS, solved: true });
    const [one] = await orm.batch([compactChunk(orm, { cursor: 0, cutoff: NOW - 30 * DAY_MS, chunk: CHUNK })]);
    expect(one.meta.changes).toBe(1);
    expect(one.meta.rows_written).toBeLessThanOrEqual(2);
    expect(24 * (MAX_CHUNKS * CHUNK * 2 + MAX_CHUNKS)).toBeLessThanOrEqual(25_000);
  });

  it("clamps a cursor past the table's end (a copied or restored database) to its last rowid", async () => {
    await reset();
    const a = await makePlayer();
    await put(a.player.id, OLD, { attempts: att(1), started: NOW - 40 * DAY_MS, solved: true });
    const last = (await rows()).at(-1)!.rowid as number;
    await db.prepare("UPDATE job_cursors SET value = 1000000000").run();
    expect(await compactDailyResults(db, NOW, 30)).toBe(0);
    expect(await cursor()).toBe(last);
    // Games after it are compacted again; a reset to 0 redoes the ones before.
    await put(a.player.id, OLD - 1, { attempts: att(2), started: NOW - 39 * DAY_MS, solved: true });
    expect(await compactDailyResults(db, NOW, 30)).toBe(1);
    await db.prepare("UPDATE job_cursors SET value = 0").run();
    expect(await compactDailyResults(db, NOW, 30)).toBe(1);
    expect((await rows()).map((r) => r.attempts)).toEqual(["[1]", "[2]"]);
  });

  it("reads one rowid range of the table per chunk, never a scan", async () => {
    const at = { cursor: 0, cutoff: NOW, chunk: CHUNK };
    for (const sql of [sqlOf(compactChunk(orm, at)), sqlOf(advanceCursor(orm, at))]) {
      const plan = await explain(sql);
      expect(plan.filter((s) => /daily_results/.test(s)).length).toBeGreaterThan(0);
      for (const step of plan.filter((s) => /daily_results/.test(s))) expect(step, sql).toMatch(/USING INTEGER PRIMARY KEY \(rowid>\?( AND rowid<\?)?\)/);
      expect(plan.join("\n"), sql).not.toMatch(/SCAN daily_results/);
    }
  });

  it("leaves the board and histogram on the daily_results_date_rank index (the attempt count is still json_array_length)", async () => {
    const r = alias(dailyResults, "r");
    const histogram = sqlOf(dailyStatsQuery(orm, "2030-01-01"));
    const board = sqlOf(
      orm
        .select({ player_id: r.player_id })
        .from(r)
        .where(and(eq(r.daily_date, "2030-01-01"), finished(r)))
        .orderBy(...RANK.order(r))
        .limit(50),
    );
    for (const sql of [histogram, board]) {
      const plan = (await explain(sql)).join("\n");
      expect(plan, sql).toMatch(/USING (COVERING )?INDEX daily_results_date_rank \(daily_date=\?\)/);
      expect(plan, sql).not.toMatch(/TEMP B-TREE FOR ORDER BY/);
    }
  });

  it("waits COMPACT_AFTER_DAYS (default 30, never under 2: today's game is replayed from its guesses)", () => {
    expect(compactAfterDays({ COMPACT_AFTER_DAYS: "30" })).toBe(30);
    expect(compactAfterDays({ COMPACT_AFTER_DAYS: "45" })).toBe(45);
    expect(compactAfterDays({})).toBe(30);
    expect(compactAfterDays({ COMPACT_AFTER_DAYS: "x" })).toBe(30);
    expect(compactAfterDays({ COMPACT_AFTER_DAYS: "1" })).toBe(2);
  });
});

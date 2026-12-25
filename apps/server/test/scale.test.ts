// At scale: a player's Daily record after years of play, and the catalogue (#103, #144): 600k titles in local D1, most below their pack's bar (popularity), as a full
// import leaves them. Every catalogue query (catalogue/queries.ts CATALOGUE, solo/progress.ts SOLO_QUERIES) must seek an index, never scan puzzles, and the hot ones
// read only the rows they need. Rows read, not time, is asserted: it is the same on any machine (part of `pnpm test`; alone: `npx vitest run test/scale.test.ts`).
import { dayDate } from "@initle/core";
import { describe, expect, it, vi } from "vitest";
import { randomPuzzles } from "../src/catalogue/draw";
import { fillInitials, numberAtBar } from "../src/catalogue/jobs";
import { CATALOGUE, LOW_UNUSED } from "../src/catalogue/queries";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import { FRESH_GAME, playGuess } from "../src/daily/game";
import { dailyRecordQuery, readDailyRecord } from "../src/daily/record";
import { findPlayerGame, readGame, saveGuess } from "../src/daily/results-repo";
import { dailyPuzzle, pickDaily } from "../src/daily/schedule";
import { soloNext } from "../src/solo/solo";
import { catalogueQueries, countingDb, dailyItem, db, explain, forgetCaches, makePlayer, orm, putResult, rowsRead, sqlOf } from "./helpers";

const SECRET = "test-progress-secret";

const PACKS = 10;
const PER_PACK = 60_000;
const TOTAL = PACKS * PER_PACK;
const USED = 3_000;
/** Popularity runs 0..999, spread evenly: a bar at 950 leaves 1 title in 20 playable, 3,000 a pack. */
const BAR = 950;
const PLAYABLE = PER_PACK / 20;
/** An index seek reads about an index entry and a row per row it yields, at most this many; a scan reads all 600,000. */
const READS_PER_ROW = 3;

/**
 * Packs of generated titles of mixed popularity, each pack's bar set first, inserted through the triggers (seq, count;
 * initials left '') as the console or an import would: only the titles at the bar get a number.
 */
async function seed() {
  for (let p = 0; p < PACKS; p++) {
    const id = `scale${"abcdefghijklmnop"[p]}`;
    await db
      .prepare("INSERT INTO packs (id, name, category, description, sort_order, min_popularity) VALUES (?, ?, 'general', 'Generated', ?, ?)")
      .bind(id, `Scale ${p}`, 1000 + p, BAR)
      .run();
    await db
      .prepare(
        `WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < ?2)
         INSERT INTO puzzles (id, pack_id, answer, hint, aliases, popularity)
         SELECT ?1 || '-' || k, ?1, 'Generated answer number ' || k || ' here', 'A made-up clue', '[]', (k * 7919) % 1000 FROM n`,
      )
      .bind(id, PER_PACK)
      .run();
  }
  // Some playable ones already Dailies, as years of play would leave.
  await db
    .prepare("UPDATE puzzles SET daily_date = date('now', '+' || (rowid + 10) || ' days') WHERE pack_id LIKE 'scale%' AND seq IS NOT NULL AND seq % ? = 0")
    .bind(Math.floor((PLAYABLE * PACKS) / USED))
    .run();
}

/** Average ms per call of `f` over `n` calls: printed only, as a shared runner's timing varies run to run. */
async function time(n: number, f: (k: number) => Promise<unknown>): Promise<number> {
  const start = performance.now();
  for (let k = 0; k < n; k++) await f(k);
  return (performance.now() - start) / n;
}

const packRow = (id: string) => db.prepare("SELECT puzzle_count AS count, next_seq - 1 AS max FROM packs WHERE id = ?").bind(id).first();

describe("a player's Daily record (GET /api/me, a finishing guess)", () => {
  /** Ten years of Dailies, every one finished. */
  const GAMES = 3_650;

  it("reads only that player's games, through their index, after years of play", { timeout: 60_000 }, async () => {
    const plan = (await explain(sqlOf(dailyRecordQuery(orm, 1)))).join("; ");
    expect(plan).toMatch(/SEARCH p USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    // Either index led by player_id serves it: the one by puzzle stays until the old Worker's indexes are dropped.
    expect(plan).toMatch(/SEARCH r USING INDEX daily_results_player_(date|puzzle) \(player_id=\?\)/);
    expect(plan).not.toMatch(/SCAN r\b/);

    const { player } = await makePlayer();
    const puzzle = (await db.prepare("SELECT id FROM puzzles LIMIT 1").first<{ id: string }>())!.id;
    await db
      .prepare(
        `WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < ?3)
         INSERT INTO daily_results (player_id, puzzle_id, daily_date, guesses, started_at, solved_at)
         SELECT ?1, ?2, date('2010-01-01', '+' || k || ' days'), 1, k * 1000, k * 1000 + 500 FROM n`,
      )
      .bind(player.id, puzzle, GAMES)
      .run();
    const today = 100_000;
    expect((await readDailyRecord(db, player.id, today)).played).toBe(GAMES);
    const read = await rowsRead(dailyRecordQuery(orm, player.id));
    const ms = await time(50, () => readDailyRecord(db, player.id, today));
    console.info(JSON.stringify({ dailyRecord: { games: GAMES, plan, rowsRead: read, avgMs: ms } }));
    expect(read).toBeLessThanOrEqual(READS_PER_ROW * (GAMES + 1));
  });
});

describe("every Daily query seeks an index", () => {
  it("reads a date's games in ranking order from its index, and one game and its guesses by their keys", async () => {
    const day = 700;
    const item = await dailyItem(day);
    const players = [];
    for (const [guesses, solved] of [[1, true], [3, true], [5, false]] as const) {
      const { player, token } = await makePlayer();
      await putResult(player.id, day, { guesses, solved });
      players.push({ player, token });
    }
    const { player: me, token } = players[0]!;
    const recorded = countingDb(db);
    forgetBoards();
    await globalBoard(recorded.db, day, me);
    await friendsBoard(recorded.db, me, dayDate(day), 0);
    await readGame(recorded.db, me.id, day, item);
    await findPlayerGame(recorded.db, token, day, item);
    const { player: next } = await makePlayer();
    await saveGuess(recorded.db, next, day, item, null, playGuess(item, FRESH_GAME, item.text).game);

    const plans = new Map<string, string[]>();
    for (const sql of new Set(recorded.statements)) plans.set(sql, await explain(sql));
    const steps = [...plans.values()].flat();
    expect(steps.filter((step) => /^SCAN (r|m|daily_results|daily_guesses)\b/.test(step))).toEqual([]);
    // The board's top, its count, my rank and the stats: a date's games through the ranking index.
    const byDate = steps.filter((step) => /^SEARCH r .*\(daily_date=\?\)$/.test(step));
    expect(byDate).toHaveLength(4);
    for (const step of byDate) expect(step).toMatch(/^SEARCH r USING (COVERING )?INDEX daily_results_date_ranking \(daily_date=\?\)$/);
    const top = [...plans].find(([sql]) => /from "daily_results" "r" .* order by/.test(sql))!;
    expect(top[1].join("; ")).not.toMatch(/TEMP B-TREE/);
    // One game, and its guesses, by their keys.
    for (const step of steps.filter((s) => /^SEARCH (daily_results|m) /.test(s))) expect(step).toMatch(/INDEX daily_results_player_date \(player_id=\? AND daily_date=\?\)/);
    const guesses = steps.filter((step) => /^SEARCH (g|daily_guesses) /.test(step));
    expect(guesses.length).toBeGreaterThanOrEqual(2);
    for (const step of guesses) expect(step).toMatch(/INDEX sqlite_autoindex_daily_guesses_1 \(player_id=\? AND daily_date=\?/);
  });
});

describe(`the catalogue at ${TOTAL.toLocaleString("en")} titles`, () => {
  it("seeds, then every catalogue query seeks an index (EXPLAIN QUERY PLAN), and the hot ones read only the rows they need", { timeout: 600_000 }, async () => {
    const seedStart = performance.now();
    await seed();
    const seedMs = performance.now() - seedStart;
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM puzzles").first<{ n: number }>())!.n;
    expect(n).toBeGreaterThanOrEqual(TOTAL);
    const packs = Array.from({ length: PACKS }, (_, p) => `scale${"abcdefghijklmnop"[p]}`);
    // Only the titles at the bar are numbered and counted.
    for (const id of packs) expect(await packRow(id)).toEqual({ count: PLAYABLE, max: PLAYABLE });

    // The catalogue and Solo queries, then hand-copied ones the schema runs on a write: the triggers' (copies of
    // migrations/0014 and 0020's statements: keep them in step) and the foreign keys' (deleting a puzzle or a pack checks
    // what names it). The timed bar move and fillInitials below cover the triggers' speed end to end.
    const queries: [string, string][] = [
      ...catalogueQueries(16),
      ["copy of trigger seq", "SELECT next_seq FROM packs WHERE id = ?"],
      ["copy of trigger count", "UPDATE packs SET next_seq = next_seq + 1, puzzle_count = puzzle_count + 1 WHERE id = ?"],
      ["copy of trigger bar moved: count", "SELECT COUNT(*) FROM puzzles WHERE pack_id = ? AND seq IS NOT NULL AND popularity >= ?"],
      ["fk daily_results", "SELECT 1 FROM daily_results WHERE puzzle_id = ?"],
      ["fk players", "SELECT 1 FROM players WHERE last_solved_puzzle_id = ?"],
      ["fk puzzles of a pack", "SELECT 1 FROM puzzles WHERE pack_id = ?"],
      ["fk solo_progress of a pack", "SELECT 1 FROM solo_progress WHERE pack_id = ?"],
    ];
    const plans: Record<string, string> = {};
    for (const [name, sql] of queries) {
      const plan = await explain(sql);
      plans[name] = plan.join("; ");
      // No step reads a whole table (or a whole index) but packs (a few rows, read whole by design), the JSON list
      // setInitials is given, and the bounded count (LIMIT 60) of the unused playable ones, which walks only their index.
      for (const step of plan) {
        if (name === "unusedLeft" && step === "SCAN puzzles USING INDEX puzzles_unused") continue;
        expect(`${name}: ${step}`).not.toMatch(/: SCAN (?!packs\b|\(subquery|(j|json_each) VIRTUAL TABLE)/);
      }
      // A seek on daily_date for `IS NULL` walks every unused puzzle: only the bounded count (LIMIT 60) may do that;
      // the others use it for a real date.
      if (!["byDate", "idByDate", "byDates", "setDaily", "unusedLeft"].includes(name)) expect(`${name}: ${plans[name]}`).not.toMatch(/daily_date=\?/);
    }
    // The draws seek their numbers, never walk a pack's playable range by popularity.
    for (const name of ["bySeqs", "unusedBySeqs", "unusedFrom", "unusedBefore"]) expect(`${name}: ${plans[name]}`).toMatch(/^\w+: SEARCH puzzles USING INDEX puzzles_(pack_seq|unused) \(pack_id=\? AND seq[=<>]\?\)/);

    forgetCaches();
    const player = (await makePlayer()).player;
    const rand = (max: number) => 1 + Math.floor(Math.random() * max);
    const ms = {
      byId: await time(200, () => CATALOGUE.byId(orm, `${packs[rand(PACKS) - 1]}-${rand(PER_PACK)}`)),
      bySeqs16: await time(200, () => CATALOGUE.bySeqs(orm, packs[rand(PACKS) - 1]!, Array.from({ length: 16 }, () => rand(PLAYABLE)))),
      byDate: await time(200, (k) => CATALOGUE.byDate(orm, `2030-01-${String((k % 28) + 1).padStart(2, "0")}`)),
      unusedFrom: await time(200, () => CATALOGUE.unusedFrom(orm, packs[rand(PACKS) - 1]!, rand(PLAYABLE))),
      packs: await time(50, () => CATALOGUE.packs(orm)),
      unusedLeft: await time(50, () => CATALOGUE.unusedLeft(orm)),
      initialsMissing: await time(50, () => CATALOGUE.initialsMissing(orm, 500, [])),
      unnumbered: await time(50, () => CATALOGUE.unnumbered(orm, 1000)),
      soloNext: await time(100, () => soloNext(db, { playerId: player.id, secret: SECRET }, packs.slice(0, 3))),
      roomDraw120: await time(20, () => randomPuzzles(db, packs, 120)),
      // For comparison only: what one full scan of the table costs.
      fullScan: await time(5, () => db.prepare("SELECT COUNT(*) FROM puzzles WHERE hint LIKE '%zz%'").first()),
    };
    const pack = packs[0]!;
    const { aDaily, atBar, packCount } = (await db
      .prepare(
        `SELECT (SELECT MIN(daily_date) FROM puzzles) AS aDaily, (SELECT COUNT(*) FROM packs) AS packCount,
                (SELECT COUNT(*) FROM puzzles p JOIN packs k ON p.pack_id = k.id WHERE p.popularity >= k.min_popularity) AS atBar`,
      )
      .first<{ aDaily: string; atBar: number; packCount: number }>())!;
    const reads = {
      byId: await rowsRead(CATALOGUE.byId(orm, `${pack}-1`)),
      bySeqs16: await rowsRead(CATALOGUE.bySeqs(orm, pack, Array.from({ length: 16 }, (_, k) => k + 1))),
      byDate: await rowsRead(CATALOGUE.byDate(orm, aDaily)),
      unusedFrom: await rowsRead(CATALOGUE.unusedFrom(orm, pack, PLAYABLE / 2)),
      packs: await rowsRead(CATALOGUE.packs(orm)),
      unusedLeft: await rowsRead(CATALOGUE.unusedLeft(orm)),
      initialsMissing: await rowsRead(CATALOGUE.initialsMissing(orm, 500, [])),
      unnumbered: await rowsRead(CATALOGUE.unnumbered(orm, 1000)),
      fullScan: (await db.prepare("SELECT COUNT(*) FROM puzzles WHERE hint LIKE '%zz%'").all()).meta.rows_read,
    };
    vi.spyOn(console, "log").mockImplementation(() => {});
    const pickStart = performance.now();
    await pickDaily(db, "2199-01-01");
    const pickDailyMs = performance.now() - pickStart;
    forgetCaches();
    const dailyStart = performance.now();
    const daily = await dailyPuzzle(db, "2199-01-01");
    const dailyMs = performance.now() - dailyStart;
    vi.restoreAllMocks();

    // Every draw is of titles at the bar: a room's 120, Solo's next, the Daily's pick.
    const solo = await soloNext(db, { playerId: player.id, secret: SECRET }, packs);
    const drawn = [...(await randomPuzzles(db, packs, 120))!.items.map((i) => i.id), solo!.item.id, daily.item.id];
    expect(drawn).toHaveLength(122);
    const below = await db
      .prepare(`SELECT COUNT(*) AS n FROM puzzles WHERE id IN (SELECT value FROM json_each(?)) AND popularity < ${BAR}`)
      .bind(JSON.stringify(drawn))
      .first<{ n: number }>();
    expect(below!.n).toBe(0);

    // The bar moves (one console edit): lowered, the titles newly at it are numbered (the scheduled job, in random
    // order) and counted; raised back, they're gaps again (their numbers kept) and the count is back.
    const barStart = performance.now();
    const barLowerRead = (await db.prepare("UPDATE packs SET min_popularity = ? WHERE id = 'scalea'").bind(BAR - 50).run()).meta.rows_read;
    expect(await numberAtBar(db)).toBe(PLAYABLE);
    const barLowerMs = performance.now() - barStart;
    expect(await packRow("scalea")).toEqual({ count: PLAYABLE * 2, max: PLAYABLE * 2 });
    expect(await numberAtBar(db)).toBe(0);
    await db.prepare("UPDATE packs SET min_popularity = ? WHERE id = 'scalea'").bind(BAR).run();
    expect(await packRow("scalea")).toEqual({ count: PLAYABLE, max: PLAYABLE * 2 });

    // One scheduled run fills up to 5,000 titles' initials.
    const fillStart = performance.now();
    const filled = await fillInitials(db);
    const fillMs = performance.now() - fillStart;
    expect(filled).toBe(5_000);

    const measured = { ...reads, barLowered: barLowerRead };
    // Printed for the PR: the plans, rows read and timings (local D1, so mostly the per-query overhead).
    console.info(
      JSON.stringify(
        { titles: n, seedMs: Math.round(seedMs), plans, rowsRead: measured, avgMs: { ...ms, pickDaily: pickDailyMs, dailyCold: dailyMs, barLowered3000: barLowerMs, fillInitials5000: fillMs } },
        null,
        2,
      ),
    );
    // Each reads a few rows per row it can return. `packs` returns every pack; `unnumbered` draws at random from every
    // title at its pack's bar, so it walks all of those (and only those); lowering one bar counts that pack's titles newly at it.
    const budgets = {
      byId: 1,
      bySeqs16: 16,
      byDate: 1,
      unusedFrom: 1,
      packs: packCount,
      unusedLeft: LOW_UNUSED,
      initialsMissing: 500,
      unnumbered: atBar + packCount,
      barLowered: PER_PACK / 10,
    };
    for (const [name, rows] of Object.entries(budgets)) expect(measured[name as keyof typeof budgets], name).toBeLessThanOrEqual(READS_PER_ROW * rows);
  });
});

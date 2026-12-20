// The catalogue at scale (#103): 500k puzzles in local D1. Every catalogue query (content.ts SQL) must seek an index,
// never scan puzzles, and the hot ones stay fast (~3 s; part of `pnpm test`; alone: `npx vitest run test/scale.test.ts`).
import { describe, expect, it, vi } from "vitest";
import { SQL, dailyPuzzle, pickDaily, randomPuzzles, soloNext, testHooks } from "../src/content";
import { db, explain, makePlayer } from "./helpers";

const SECRET = "test-progress-secret";

const PACKS = 10;
const PER_PACK = 50_000;
const TOTAL = PACKS * PER_PACK;
const USED = 3_000;

/** A pack of `n` generated puzzles, inserted through the triggers (seq, count) as the console or an import would. */
async function seed() {
  for (let p = 0; p < PACKS; p++) {
    const id = `scale${"abcdefghijklmnop"[p]}`;
    await db.prepare("INSERT INTO packs (id, name, category, description, sort_order) VALUES (?, ?, 'general', 'Generated', ?)").bind(id, `Scale ${p}`, 1000 + p).run();
    await db
      .prepare(
        `WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < ?2)
         INSERT INTO puzzles (id, pack_id, answer, hint, aliases)
         SELECT ?1 || '-' || k, ?1, 'Generated answer number ' || k || ' here', 'A made-up clue', '[]' FROM n`,
      )
      .bind(id, PER_PACK)
      .run();
  }
  // Some of them already Dailies, as years of play would leave.
  await db.prepare("UPDATE puzzles SET daily_date = date('now', '+' || (rowid % 100000 + 10) || ' days') WHERE pack_id LIKE 'scale%' AND rowid % ? = 0").bind(Math.floor(TOTAL / USED)).run();
}

/** Average ms per call of `f` over `n` calls. */
async function time(n: number, f: (k: number) => Promise<unknown>): Promise<number> {
  const start = performance.now();
  for (let k = 0; k < n; k++) await f(k);
  return (performance.now() - start) / n;
}

describe(`the catalogue at ${TOTAL.toLocaleString("en")} puzzles`, () => {
  it("seeds, then every catalogue query seeks an index (EXPLAIN QUERY PLAN), and the hot ones are fast", { timeout: 600_000 }, async () => {
    const seedStart = performance.now();
    await seed();
    const seedMs = performance.now() - seedStart;
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM puzzles").first<{ n: number }>())!.n;
    expect(n).toBeGreaterThanOrEqual(TOTAL);

    // The queries of content.ts, and the ones the schema runs on a write: the triggers' (seq, count) and the
    // foreign keys' (deleting a puzzle or a pack checks what names it).
    const queries: [string, string][] = [
      ...Object.entries(SQL).map(([name, q]): [string, string] => [name, typeof q === "function" ? q(16) : q]),
      ["trigger seq", "SELECT next_seq FROM packs WHERE id = ?"],
      ["trigger count", "UPDATE packs SET next_seq = next_seq + 1, puzzle_count = puzzle_count + 1 WHERE id = ?"],
      ["fk daily_results", "SELECT 1 FROM daily_results WHERE puzzle_id = ?"],
      ["fk players", "SELECT 1 FROM players WHERE last_solved_puzzle_id = ?"],
      ["fk puzzles of a pack", "SELECT 1 FROM puzzles WHERE pack_id = ?"],
      ["fk solo_progress of a pack", "SELECT 1 FROM solo_progress WHERE pack_id = ?"],
    ];
    const plans: Record<string, string> = {};
    for (const [name, sql] of queries) {
      const plan = await explain(sql);
      plans[name] = plan.join("; ");
      // No step reads a whole table (or a whole index) but packs (a few rows, read whole by design).
      for (const step of plan) expect(`${name}: ${step}`).not.toMatch(/: SCAN (?!packs\b|\(subquery)/);
      // A seek on daily_date for `IS NULL` walks every unused puzzle: only the bounded count (LIMIT 60) may do that;
      // the others use it for a real date.
      if (!["byDate", "byDates", "setDaily", "unusedLeft"].includes(name)) expect(`${name}: ${plans[name]}`).not.toMatch(/daily_date=\?/);
    }

    testHooks.forget();
    const player = (await makePlayer()).player;
    const packs = Array.from({ length: PACKS }, (_, p) => `scale${"abcdefghijklmnop"[p]}`);
    const rand = (max: number) => 1 + Math.floor(Math.random() * max);
    const ms = {
      byId: await time(200, () => db.prepare(SQL.byId).bind(`${packs[rand(PACKS) - 1]}-${rand(PER_PACK)}`).first()),
      bySeqs16: await time(200, () => db.prepare(SQL.bySeqs(16)).bind(packs[rand(PACKS) - 1], ...Array.from({ length: 16 }, () => rand(PER_PACK))).all()),
      byDate: await time(200, (k) => db.prepare(SQL.byDate).bind(`2030-01-${String((k % 28) + 1).padStart(2, "0")}`).first()),
      unusedFrom: await time(200, () => db.prepare(SQL.unusedFrom).bind(packs[rand(PACKS) - 1], rand(PER_PACK)).first()),
      packs: await time(50, () => db.prepare(SQL.packs).all()),
      unusedLeft: await time(50, () => db.prepare(SQL.unusedLeft).first()),
      soloNext: await time(100, () => soloNext(db, { playerId: player.id, secret: SECRET }, packs.slice(0, 3))),
      roomDraw120: await time(20, () => randomPuzzles(db, packs, 120)),
      // For comparison only: what one full scan of the table costs.
      fullScan: await time(5, () => db.prepare("SELECT COUNT(*) FROM puzzles WHERE hint LIKE '%zz%'").first()),
    };
    vi.spyOn(console, "log").mockImplementation(() => {});
    const pickStart = performance.now();
    await pickDaily(db, "2199-01-01");
    const pickDailyMs = performance.now() - pickStart;
    testHooks.forget();
    const dailyStart = performance.now();
    await dailyPuzzle(db, "2199-01-01");
    const dailyMs = performance.now() - dailyStart;
    vi.restoreAllMocks();

    // Printed for the PR: the plans and timings (local D1, so mostly the per-query overhead).
    console.info(JSON.stringify({ puzzles: n, seedMs: Math.round(seedMs), plans, avgMs: { ...ms, pickDaily: pickDailyMs, dailyCold: dailyMs } }, null, 2));
    // A full scan of 500k rows takes tens of ms or more; an index seek well under one.
    for (const [name, t] of Object.entries({ byId: ms.byId, bySeqs16: ms.bySeqs16, byDate: ms.byDate, unusedFrom: ms.unusedFrom, unusedLeft: ms.unusedLeft }))
      expect(t, name).toBeLessThan(10);
    expect(ms.soloNext).toBeLessThan(30);
    expect(ms.roomDraw120).toBeLessThan(100);
    expect(pickDailyMs).toBeLessThan(50);
  });
});

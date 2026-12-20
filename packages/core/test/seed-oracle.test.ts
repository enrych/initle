// @ts-ignore: core has no Node types; this one-time check is removed with packs-data.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DAILY_EPOCH, PACKS, dailyItem } from "../src";

// One-time check (#31): every row of the seed SQL carries the date its puzzle has in the compiled Daily order, so
// whenever the migration runs, the dates it keeps are the compiled schedule.
describe("seed SQL dates are the compiled Daily order", () => {
  it("for every puzzle", () => {
    const sql = readFileSync(new URL("../../../apps/server/migrations/0009_puzzles_seed.sql", import.meta.url), "utf8");
    const rows = [...sql.matchAll(/^INSERT INTO puzzles .* VALUES \('([a-z]+-\d+)', .*CASE WHEN '(\d{4}-\d\d-\d\d)' <= date\('now', '\+1 day'\) THEN '\2' END\);$/gm)];
    const total = Object.values(PACKS).reduce((n, p) => n + p.items.length, 0);
    expect(rows.length).toBe(total);
    for (const [, id, date] of rows) expect(dailyItem((Date.parse(date!) - DAILY_EPOCH) / 86_400_000 + 1).id, date).toBe(id);
  });
});

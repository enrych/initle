import { describe, expect, it } from "vitest";
import { db } from "./helpers";

// The seed (migrations/0009) was checked against the compiled packs and Daily order before packs-data.ts was
// deleted (#31: every row equal to its compiled entry, every date the compiled dailyItem(day)). These hashes pin
// what was checked: the migration must keep producing exactly that.
const sha256 = async (rows: unknown[]) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(rows))))].map((b) => b.toString(16).padStart(2, "0")).join("");

const PACKS_SHA = "86874eb10d03fd3a4a2082c3c36ec444e8f35a647502804a9a949e5d600dcbd6";
const PUZZLES_SHA = "490b86ea7b7c6ae09bdf6f95a7278f102191695bbfe5f1ce102cb04f89d4e07f";
/** 2026-11-01 .. 2026-12-21: the Dailies played before the switch, and the day after this was written. */
const SCHEDULE_SHA = "2c12f5f743075814544b53889dc6458a7ab03f7c9fec894ff85e92de86c3186d";

const all = async (sql: string) => (await db.prepare(sql).all()).results;

describe("puzzles seed (#31)", () => {
  it("packs and puzzles are the compiled ones", async () => {
    expect(await sha256(await all("SELECT id, name, category, description, sort_order FROM packs ORDER BY sort_order"))).toBe(PACKS_SHA);
    const puzzles = await all("SELECT id, pack_id, answer, hint, aliases, about FROM puzzles ORDER BY id");
    expect(puzzles.length).toBe(2110);
    expect(await sha256(puzzles)).toBe(PUZZLES_SHA);
  });

  it("the schedule is the compiled Daily order, every day from 2026-11-01 to tomorrow", async () => {
    expect(await sha256(await all("SELECT daily_date, id FROM puzzles WHERE daily_date <= '2026-12-21' ORDER BY daily_date"))).toBe(SCHEDULE_SHA);
    const dates = (await all("SELECT daily_date FROM puzzles WHERE daily_date <= date('now', '+1 day') ORDER BY daily_date")).map((r) => r.daily_date);
    const expected: string[] = [];
    for (let t = Date.UTC(2026, 10, 1); expected.at(-1) !== new Date(Date.now() + 86_400_000).toISOString().slice(0, 10); t += 86_400_000)
      expected.push(new Date(t).toISOString().slice(0, 10));
    expect(dates).toEqual(expected);
  });
});

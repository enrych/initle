// Migration 0024's backfill (#168): every player's streaks again from their finished games, counting days played.
// It runs once on deploy, on an empty database here: these tests run its statement again on fixtures.
import { dateDay } from "@initle/core";
import { type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { db, makePlayer, putResult } from "./helpers";

const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const backfill = migrations.find((m) => m.name.startsWith("0024_"))!.queries.find((q) => q.includes("WITH played_days"))!;

const streakOf = async (id: number) =>
  db.prepare("SELECT cur_streak c, best_streak b, last_played_date d, last_solved_date s FROM players WHERE id = ?").bind(id).first();

/** Finished games on each date from `first` to `last`, failed on the dates in `failed`. */
async function playEveryDay(playerId: number, first: string, last: string, failed: string[] = []) {
  for (let day = dateDay(first); day <= dateDay(last); day++) {
    const solved = !failed.some((date) => dateDay(date) === day);
    await putResult(playerId, day, { guesses: solved ? 2 : 5, solved });
  }
}

describe("streak backfill (migration 0024)", () => {
  it("counts consecutive dates played, solved or failed, up to the last date played; a missed date breaks a run", async () => {
    const { player: regular } = await makePlayer("Regular");
    await playEveryDay(regular.id, "2026-11-29", "2026-12-04", ["2026-11-30", "2026-12-04"]);
    await playEveryDay(regular.id, "2026-12-06", "2026-12-21", ["2026-12-19", "2026-12-20", "2026-12-21"]);
    await db.prepare("UPDATE players SET cur_streak = 13, best_streak = 13, last_solved_date = '2026-12-21' WHERE id = ?").bind(regular.id).run();

    const { player: lapsed } = await makePlayer("Lapsed");
    await playEveryDay(lapsed.id, "2026-12-01", "2026-12-03");
    await playEveryDay(lapsed.id, "2026-12-10", "2026-12-10", ["2026-12-10"]);
    await putResult(lapsed.id, dateDay("2026-12-11"), { guesses: 1, solved: false, done: false });

    await db.prepare(backfill).run();

    expect(await streakOf(regular.id)).toEqual({ c: 16, b: 16, d: "2026-12-21", s: "2026-12-21" });
    expect(await streakOf(lapsed.id)).toEqual({ c: 1, b: 3, d: "2026-12-10", s: "2026-12-10" });
  });

  it("keeps a best streak higher than the games show, and leaves a player with no finished game alone", async () => {
    const { player: veteran } = await makePlayer("Veteran");
    await db.prepare("UPDATE players SET cur_streak = 0, best_streak = 20 WHERE id = ?").bind(veteran.id).run();
    await playEveryDay(veteran.id, "2026-12-20", "2026-12-21");
    const { player: starter } = await makePlayer("Starter");
    await putResult(starter.id, dateDay("2026-12-21"), { guesses: 2, solved: false, done: false });

    await db.prepare(backfill).run();

    expect(await streakOf(veteran.id)).toEqual({ c: 2, b: 20, d: "2026-12-21", s: "2026-12-21" });
    expect(await streakOf(starter.id)).toEqual({ c: 0, b: 0, d: null, s: null });
  });
});

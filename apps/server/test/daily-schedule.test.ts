// The Daily's schedule (#191): each date's initials, picked ahead from the playable ones by the hourly job.
import { DAY_MS, ROUND_COUNT, dateDay, dayDate, dayNumber } from "@initle/core";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NO_REPEAT_DAYS, pickDailiesAhead, pickDaily } from "../src/daily/schedule";
import worker from "../src/index";
import { drawInitials } from "../src/names/initials-draw";
import { rebuildPlayableInitialsIfAsked } from "../src/names/playable-initials";
import { REVIEW_ONE_OFF_DAYS } from "../src/names/review-queue";
import { countingDb, db, loadNamesSeed } from "./helpers";

const NOW = Date.UTC(2027, 0, 1, 12);
const TODAY = dayNumber(NOW);
/** Days the job keeps picked ahead of today on a pool large enough (#240). */
const MOST_DAYS_AHEAD = 30;

type Daily = { daily_date: string; initials: string };
const dailies = () => db.prepare("SELECT daily_date, initials FROM dailies ORDER BY daily_date").all<Daily>().then((r) => r.results);
const playableCount = async () => (await db.prepare("SELECT COUNT(*) AS n FROM playable_initials").first<{ n: number }>())!.n;

/** Replace the playable initials with `count` made-up ones: AAA, AAB, … */
async function setPlayablePool(count: number) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const made = Array.from({ length: count }, (_, k) => `${letters[Math.floor(k / 676) % 26]}${letters[Math.floor(k / 26) % 26]}${letters[k % 26]}`);
  await db.batch([
    db.prepare("DELETE FROM playable_initials"),
    db.prepare("INSERT INTO playable_initials (initials, well_known, total, draw_number) SELECT value, 15, 15, key + 1 FROM json_each(?)").bind(JSON.stringify(made)),
  ]);
}

/** A random source that is the same on every run: a fixed sequence of numbers in [0, 1). */
function fixedRandom() {
  let state = 7;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** Run the schedule's hourly step once a day for `days` days from NOW. */
async function runForDays(days: number) {
  const random = fixedRandom();
  for (let day = 0; day < days; day++) await pickDailiesAhead(db, NOW + day * DAY_MS, random);
}

/** The fewest days between two Dailies of the same initials, or null when none repeat. */
function shortestRepeat(picked: readonly Daily[]): number | null {
  const lastDay = new Map<string, number>();
  let shortest: number | null = null;
  for (const daily of picked) {
    const day = dateDay(daily.daily_date);
    const before = lastDay.get(daily.initials);
    if (before !== undefined) shortest = Math.min(shortest ?? Infinity, day - before);
    lastDay.set(daily.initials, day);
  }
  return shortest;
}

beforeAll(async () => {
  await loadNamesSeed();
  await rebuildPlayableInitialsIfAsked(db, NOW);
});

// One database for the whole file: each test starts with the seed's playable initials and no Daily.
afterEach(async () => {
  vi.restoreAllMocks();
  await db.batch([
    db.prepare("DELETE FROM dailies"),
    db.prepare("INSERT OR REPLACE INTO name_settings (id, well_known_fame, min_well_known, playable_rebuilt_at) VALUES (1, 100000, 15, NULL)"),
  ]);
  await rebuildPlayableInitialsIfAsked(db, NOW);
});

describe("the Daily's schedule", () => {
  it(`keeps yesterday's (UTC), today's and the next ${MOST_DAYS_AHEAD} dates picked on a large pool, each from the playable initials`, async () => {
    await setPlayablePool(500);
    await pickDailiesAhead(db, NOW);
    const picked = await dailies();
    expect(picked.map((d) => d.daily_date)).toEqual(Array.from({ length: MOST_DAYS_AHEAD + 2 }, (_, k) => dayDate(TODAY - 1 + k)));
    const playable = await db.prepare("SELECT initials FROM playable_initials").all<{ initials: string }>();
    for (const daily of picked) expect(playable.results.map((p) => p.initials)).toContain(daily.initials);
  });

  it("survives the hourly job stalling for four weeks: every zone's today still has its Daily", async () => {
    await setPlayablePool(500);
    await pickDailiesAhead(db, NOW);
    const picked = new Set((await dailies()).map((d) => d.daily_date));
    for (let day = 0; day <= 28; day++) {
      const at = NOW + day * DAY_MS;
      // UTC-12 is on UTC's yesterday until noon UTC, UTC+14 on UTC's tomorrow from 10:00 UTC.
      for (const zoneDay of [dayNumber(at) - 1, dayNumber(at), dayNumber(at) + 1]) expect(picked).toContain(dayDate(zoneDay));
    }
  });

  it("picks fewer days ahead on a small pool, so Solo and a room's most rounds can still be drawn", async () => {
    await setPlayablePool(20);
    await runForDays(3);
    // Each run keeps 20 - ROUND_COUNT.MAX dates picked from UTC's yesterday on; two of the runs' yesterdays have passed.
    expect(await dailies()).toHaveLength(2 + 20 - ROUND_COUNT.MAX);
    expect(await drawInitials(db, ROUND_COUNT.MAX, NOW + 2 * DAY_MS)).toMatchObject({ result: "drawn" });
  });

  it("on the seed's pool, Solo and rooms can still draw every day", async () => {
    for (let day = 0; day < 10; day++) {
      const at = NOW + day * DAY_MS;
      await pickDailiesAhead(db, at);
      expect(await drawInitials(db, 1, at)).toMatchObject({ result: "drawn" });
      expect(await drawInitials(db, ROUND_COUNT.MAX, at)).toMatchObject({ result: "drawn" });
    }
  });

  it("keeps yesterday's through 2 days ahead picked, however small the pool", async () => {
    await setPlayablePool(5);
    await pickDailiesAhead(db, NOW);
    expect((await dailies()).map((d) => d.daily_date)).toEqual([TODAY - 1, TODAY, TODAY + 1, TODAY + 2].map(dayDate));
  });

  it("never changes a Daily once picked, and takes one D1 trip when nothing is missing", async () => {
    await pickDailiesAhead(db, NOW);
    const picked = await dailies();
    const { db: counted, trips } = countingDb(db);
    await pickDailiesAhead(counted, NOW);
    expect(trips.n).toBe(1);
    expect(await pickDaily(db, dayDate(TODAY))).toEqual({ result: "picked", initials: picked[1]!.initials });
    expect(await dailies()).toEqual(picked);
  });

  it("picks only the dates that are missing, as after a run that failed", async () => {
    await pickDailiesAhead(db, NOW);
    const picked = await dailies();
    await db.prepare("DELETE FROM dailies WHERE daily_date = ?").bind(dayDate(TODAY + 1)).run();
    await pickDailiesAhead(db, NOW);
    const repicked = await dailies();
    expect(repicked.map((d) => d.daily_date)).toEqual(picked.map((d) => d.daily_date));
    expect(repicked.filter((d) => d.daily_date !== dayDate(TODAY + 1))).toEqual(picked.filter((d) => d.daily_date !== dayDate(TODAY + 1)));
  });

  it(`keeps the same initials more than ${NO_REPEAT_DAYS} days apart, over two simulated years of a pool of 500`, { timeout: 30_000 }, async () => {
    await setPlayablePool(500);
    await runForDays(2 * NO_REPEAT_DAYS);
    const picked = await dailies();
    expect(picked).toHaveLength(2 * NO_REPEAT_DAYS + MOST_DAYS_AHEAD + 1);
    expect(picked.map((d) => dateDay(d.daily_date))).toEqual(picked.map((_, k) => TODAY - 1 + k));
    expect(shortestRepeat(picked)).toBeGreaterThan(NO_REPEAT_DAYS);
  });

  it("goes round a pool smaller than a year in turn: every initials is used before any repeats, then the longest unused", async () => {
    const pool = await playableCount();
    expect(pool).toBeLessThan(NO_REPEAT_DAYS);
    await runForDays(4 * pool);
    const picked = await dailies();
    expect(new Set(picked.slice(0, pool).map((d) => d.initials)).size).toBe(pool);
    expect(shortestRepeat(picked)).toBe(pool);
  });

  it("picks at random among the initials unused in the window, each as likely", async () => {
    await setPlayablePool(5);
    await db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, 'AAB'), (?, 'AAD')").bind(dayDate(TODAY - 10), dayDate(TODAY - 20)).run();
    const unused = ["AAA", "AAC", "AAE"];
    for (const [k, initials] of unused.entries()) {
      const landingOnKth = () => (k + 0.5) / unused.length;
      expect(await pickDaily(db, dayDate(TODAY + k), landingOnKth)).toEqual({ result: "picked", initials });
      await db.prepare("DELETE FROM dailies WHERE daily_date = ?").bind(dayDate(TODAY + k)).run();
    }
  });

  it(`doesn't repeat initials ${NO_REPEAT_DAYS} days later to the day, and may the day after`, async () => {
    await setPlayablePool(2);
    await db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, 'AAA'), (?, 'AAB')").bind(dayDate(TODAY - NO_REPEAT_DAYS), dayDate(TODAY - NO_REPEAT_DAYS - 1)).run();
    // A random 0 takes the first unused by draw number: AAA, were it unused.
    expect(await pickDaily(db, dayDate(TODAY), () => 0)).toEqual({ result: "picked", initials: "AAB" });
  });

  it("is not ready while no initials are playable: nothing is picked, an error is logged, and nothing fails", async () => {
    await pickDaily(db, dayDate(TODAY - 1));
    const yesterday = await dailies();
    await setPlayablePool(0);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await pickDailiesAhead(db, NOW);
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/No playable initials.*2027-01-01/));
    expect(await dailies()).toEqual(yesterday);
    expect(await pickDaily(db, dayDate(TODAY))).toEqual({ result: "not-ready" });
    // A date that has its Daily still has it.
    expect(await pickDaily(db, dayDate(TODAY - 1))).toEqual({ result: "picked", initials: yesterday[0]!.initials });
  });

  it("picks in one D1 trip, reading no more than the playable initials", async () => {
    const { db: counted, trips } = countingDb(db);
    expect(await pickDaily(counted, dayDate(TODAY))).toMatchObject({ result: "picked" });
    expect(trips).toMatchObject({ n: 1, statements: 2 });
    // Each playable initials is read, looked up among the Dailies and sorted: about 8 rows by D1's count.
    expect(trips.rowsRead).toBeLessThanOrEqual(10 * (await playableCount()));
  });

  it("takes a date only as a real calendar date", async () => {
    const insert = (date: string) => db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, 'TS')").bind(date).run();
    await expect(insert("2027-02-30")).rejects.toThrow(/CHECK/);
    await expect(insert("2027-2-3")).rejects.toThrow(/CHECK/);
    await expect(db.prepare("INSERT INTO dailies (daily_date, initials) VALUES ('2027-02-03', 'ts')").run()).rejects.toThrow(/CHECK/);
  });
});

describe("the hourly job", () => {
  const runScheduled = (testEnv: Env) => worker.scheduled({ scheduledTime: NOW, cron: "0 * * * *", noRetry() {} }, testEnv);

  it("rebuilds the playable initials when asked, then picks the Dailies from them", async () => {
    await db.batch([db.prepare("DELETE FROM playable_initials"), db.prepare("UPDATE name_settings SET playable_rebuilt_at = NULL")]);
    await runScheduled({ ...env, MAINTENANCE: "" } as Env);
    expect(await playableCount()).toBeGreaterThan(0);
    // The run's own time decides the dates, as it decides every step of the job. The seed's small pool keeps a room's
    // most rounds drawable.
    const window = (await playableCount()) - ROUND_COUNT.MAX;
    expect((await dailies()).map((d) => d.daily_date)).toEqual(Array.from({ length: window }, (_, k) => dayDate(TODAY - 1 + k)));
  });

  it("still picks the Dailies and queues the streak reminders when an earlier step fails, then fails itself so the run is seen", async () => {
    const queued: unknown[] = [];
    const REMINDERS = { sendBatch: async (messages: unknown[]) => void queued.push(...messages) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.prepare("DELETE FROM name_settings").run();
    await expect(runScheduled({ ...env, MAINTENANCE: "", REMINDERS } as unknown as Env)).rejects.toThrow(/name_settings has no row/);
    expect(await dailies()).toHaveLength((await playableCount()) - ROUND_COUNT.MAX);
    expect(queued.length).toBeGreaterThan(0);
  });

  it("on a database with no names yet, picks nothing and doesn't fail", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.batch([db.prepare("DELETE FROM playable_initials"), db.prepare("UPDATE name_settings SET min_well_known = 1000000")]);
    await runScheduled({ ...env, MAINTENANCE: "" } as Env);
    expect(await playableCount()).toBe(0);
    expect(await dailies()).toEqual([]);
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/No playable initials/));
  });

  it("prunes the review queue's old one-offs", async () => {
    const insert = "INSERT INTO entry_reviews (kind, initials, text, count, first_at, last_at) VALUES ('not_counted', 'TS', ?1, 1, ?2, ?2)";
    await db.batch([db.prepare(insert).bind("typed once long ago", NOW - (REVIEW_ONE_OFF_DAYS + 1) * DAY_MS), db.prepare(insert).bind("typed once lately", NOW - DAY_MS)]);
    await runScheduled({ ...env, MAINTENANCE: "" } as Env);
    const queued = await db.prepare("SELECT text FROM entry_reviews").all<{ text: string }>();
    expect(queued.results).toEqual([{ text: "typed once lately" }]);
    await db.prepare("DELETE FROM entry_reviews").run();
  });

  it("writes nothing while writes are paused", async () => {
    await db.batch([db.prepare("DELETE FROM playable_initials"), db.prepare("UPDATE name_settings SET playable_rebuilt_at = NULL")]);
    await runScheduled({ ...env, MAINTENANCE: "writes" } as Env);
    expect(await playableCount()).toBe(0);
    expect(await dailies()).toEqual([]);
  });
});

// The owner's settings (#322, #339): read through one per-isolate cache, so a game start or an entry costs no settings
// read while it is fresh, and a change in the D1 console applies within SETTINGS_TTL_MS. A failed read is never kept.
import { DIFFICULTY_LEVELS, MINUTE_MS } from "@initle/core";
import { database } from "@initle/db/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_TTL_MS, forgetGameSettings, levelsPlayableBar, loadEntrySettings, loadGameSettings } from "../src/names/game-settings";
import { countingDb, db, setSetting } from "./helpers";

const NOW = Date.parse("2027-06-01T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  forgetGameSettings();
});

afterEach(() => vi.useRealTimers());

describe("the settings", () => {
  it("start with the levels #339 set: Easy 150+, Medium 50–149, Hard 15–49, Impossible 5–14; easy days Easy, hard days Medium and Hard", async () => {
    const values = await loadGameSettings(database(db));
    expect(levelsPlayableBar(values, DIFFICULTY_LEVELS).ranges).toEqual([
      { min: 150, max: null },
      { min: 50, max: 149 },
      { min: 15, max: 49 },
      { min: 5, max: 14 },
    ]);
    expect([values.daily_easy_levels, values.daily_hard_levels]).toEqual([["easy"], ["medium", "hard"]]);
  });

  it("are read from D1 once a minute: a second read within it makes no query", async () => {
    expect(SETTINGS_TTL_MS).toBe(MINUTE_MS);
    const { db: counted, trips } = countingDb(db);
    const orm = database(counted);
    const first = await loadGameSettings(orm);
    expect(trips.n).toBe(1);
    expect((await loadEntrySettings(orm)).typo_suggestions_enabled).toBe(first.typo_suggestions_enabled);
    expect(await loadGameSettings(orm)).toEqual(first);
    expect(trips.n).toBe(1);
  });

  it("apply a change made in D1 once the minute is up", async () => {
    const orm = database(db);
    const before = (await loadGameSettings(orm)).daily_easy_seconds;
    await db.prepare("UPDATE settings SET value = '75' WHERE name = 'daily_easy_seconds'").run();
    try {
      vi.setSystemTime(NOW + SETTINGS_TTL_MS - 1);
      expect((await loadGameSettings(orm)).daily_easy_seconds).toBe(before);
      vi.setSystemTime(NOW + SETTINGS_TTL_MS);
      expect((await loadGameSettings(orm)).daily_easy_seconds).toBe(75);
    } finally {
      await setSetting("daily_easy_seconds", before);
    }
  });

  it("apply a change to a level's range once the minute is up: a draw reads its levels from them", async () => {
    const orm = database(db);
    const before = levelsPlayableBar(await loadGameSettings(orm), ["impossible"]);
    await db.prepare("UPDATE settings SET value = '8' WHERE name = 'level_impossible_min_well_known'").run();
    try {
      vi.setSystemTime(NOW + SETTINGS_TTL_MS - 1);
      expect(levelsPlayableBar(await loadGameSettings(orm), ["impossible"])).toEqual(before);
      vi.setSystemTime(NOW + SETTINGS_TTL_MS);
      expect(levelsPlayableBar(await loadGameSettings(orm), ["impossible"])).toEqual({ minViews: before.minViews, ranges: [{ min: 8, max: 14 }] });
    } finally {
      await setSetting("level_impossible_min_well_known", before.ranges[0]!.min);
    }
  });

  it("keep no failed read: the next read goes to D1 again", async () => {
    const down = () => Promise.reject(new Error("D1 is down"));
    const failing = { prepare: () => ({ bind: () => ({ all: down, raw: down }), all: down, raw: down }) } as unknown as D1Database;
    await expect(loadGameSettings(database(failing))).rejects.toThrow();
    const { db: counted, trips } = countingDb(db);
    await loadGameSettings(database(counted));
    expect(trips.n).toBe(1);
  });
});

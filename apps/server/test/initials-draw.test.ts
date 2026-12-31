// Drawing a game's initials (#272): playable by the owner's settings as they are at the draw, at random, and a Daily's
// drawn once per date and never again.
import { dayDate, dayNumber } from "@initle/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { drawInitials, findOrDrawDaily } from "../src/names/initials-draw";
import { addEntity, db, initialsIdOf, setSetting } from "./helpers";

const NOW = 1_800_000_000_000;
const TODAY = dayNumber(NOW);
const WELL_KNOWN = 200_000;
const OBSCURE = 5_000;
const MIN_WELL_KNOWN = 3;

/** `count` made-up entities that all fit `initials` (one word per letter), each of `views`. */
async function addEntitiesFitting(initials: string, count: number, views: number | null) {
  for (let k = 0; k < count; k++) {
    const suffix = String.fromCharCode(97 + (k % 26)).repeat(1 + Math.floor(k / 26));
    await addEntity([...initials].map((letter) => `${letter}${suffix}`).join(" "), views);
  }
}

const dailyDateOf = (initials: string) => db.prepare("SELECT daily_date FROM initials WHERE initials = ?").bind(initials).first<{ daily_date: string | null }>().then((r) => r!.daily_date);
const setDailyDate = (initials: string, date: string | null) => db.prepare("UPDATE initials SET daily_date = ? WHERE initials = ?").bind(date, initials).run();
/** A random source that returns `values` in turn. */
const inTurn = (values: number[]) => {
  let k = 0;
  return () => values[k++ % values.length]!;
};

const PLAYABLE = ["AB", "CD", "EF", "GH"];

/** The initials a draw of `count` drew, failing the test when it drew none. */
async function drawn(count: number, random?: () => number): Promise<string[]> {
  const draw = await drawInitials(db, count, NOW, random);
  if (draw.result !== "drawn") throw new Error("Nothing was drawn");
  return draw.initials;
}

beforeEach(async () => {
  await setSetting("well_known_min_views", 100_000);
  await setSetting("playable_min_well_known", MIN_WELL_KNOWN);
  for (const initials of PLAYABLE) await addEntitiesFitting(initials, MIN_WELL_KNOWN, WELL_KNOWN);
});

// One database for the whole file: each test starts from no names data.
afterEach(async () => {
  await db.batch([db.prepare("DELETE FROM entity_aliases"), db.prepare("DELETE FROM entities"), db.prepare("DELETE FROM initials")]);
  await setSetting("well_known_min_views", 100_000);
  await setSetting("playable_min_well_known", 15);
});

describe("a game's draw", () => {
  it("is as many different playable initials as asked for", async () => {
    const initials = await drawn(3);
    expect(new Set(initials).size).toBe(3);
    for (const one of initials) expect(PLAYABLE).toContain(one);
  });

  it("never draws initials with fewer well-known entities than the owner's minimum", async () => {
    await addEntitiesFitting("IJ", MIN_WELL_KNOWN - 1, WELL_KNOWN);
    await addEntitiesFitting("IJ", 5, OBSCURE);
    await addEntitiesFitting("KL", 5, null);
    for (let game = 0; game < 10; game++) expect(await drawInitials(db, PLAYABLE.length, NOW)).toMatchObject({ result: "drawn", initials: expect.not.arrayContaining(["IJ", "KL"]) });
    expect(await drawInitials(db, PLAYABLE.length + 1, NOW)).toEqual({ result: "not-ready" });
  });

  it("counts an entity once however many of its aliases fit", async () => {
    await addEntity("Mno Pqr", WELL_KNOWN, ["Mnop Pqrs", "Mn Pq"]);
    await addEntity("Mnx Pqx", WELL_KNOWN);
    expect(await drawInitials(db, PLAYABLE.length + 1, NOW)).toEqual({ result: "not-ready" });
    await addEntity("Mny Pqy", WELL_KNOWN);
    expect(await drawInitials(db, PLAYABLE.length + 1, NOW)).toMatchObject({ result: "drawn", initials: expect.arrayContaining(["MP"]) });
  });

  it("follows the settings as they are at the draw", async () => {
    await addEntitiesFitting("IJ", MIN_WELL_KNOWN, OBSCURE);
    expect(await drawInitials(db, PLAYABLE.length + 1, NOW)).toEqual({ result: "not-ready" });
    await setSetting("well_known_min_views", OBSCURE);
    expect(await drawInitials(db, PLAYABLE.length + 1, NOW)).toMatchObject({ result: "drawn" });
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN + 1);
    expect(await drawInitials(db, 1, NOW)).toEqual({ result: "not-ready" });
  });

  it("refuses a setting outside its limits instead of drawing", async () => {
    await setSetting("playable_min_well_known", 0);
    await expect(drawInitials(db, 1, NOW)).rejects.toThrow(/playable_min_well_known/);
    await setSetting("playable_min_well_known", "15");
    await expect(drawInitials(db, 1, NOW)).rejects.toThrow(/playable_min_well_known/);
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN);
    await setSetting("well_known_min_views", -1);
    await expect(drawInitials(db, 1, NOW)).rejects.toThrow(/well_known_min_views/);
  });

  it("is not ready when nothing is playable", async () => {
    await db.batch([db.prepare("DELETE FROM entity_aliases"), db.prepare("DELETE FROM entities"), db.prepare("DELETE FROM initials")]);
    expect(await drawInitials(db, 1, NOW)).toEqual({ result: "not-ready" });
  });

  it("draws in the order the random source decides: any playable initials can come first", async () => {
    const ids = await Promise.all(PLAYABLE.map((initials) => initialsIdOf(initials)));
    const highest = Math.max(...ids);
    for (const [k, initials] of PLAYABLE.entries()) expect(await drawn(1, inTurn([(ids[k]! - 0.5) / highest]))).toEqual([initials]);
  });

  it("never draws a Daily's initials from the earliest date in use on, but may a Daily long past", async () => {
    await setDailyDate("AB", dayDate(TODAY + 1));
    await setDailyDate("CD", dayDate(TODAY - 1));
    await setDailyDate("EF", dayDate(TODAY - 2));
    for (let game = 0; game < 10; game++) expect((await drawn(2)).sort()).toEqual(["EF", "GH"]);
  });
});

describe("a Daily's draw", () => {
  it("draws playable initials once for a date and keeps them", async () => {
    const date = dayDate(TODAY);
    const drawn = await findOrDrawDaily(db, date);
    expect(PLAYABLE).toContain(drawn);
    expect(await dailyDateOf(drawn!)).toBe(date);
    for (let ask = 0; ask < 5; ask++) expect(await findOrDrawDaily(db, date)).toBe(drawn);
  });

  it("never draws initials that were a Daily before", async () => {
    const dates = PLAYABLE.map((_, k) => dayDate(TODAY + k));
    const drawn = [];
    for (const date of dates) drawn.push(await findOrDrawDaily(db, date));
    expect(drawn.sort()).toEqual(PLAYABLE);
    expect(await findOrDrawDaily(db, dayDate(TODAY + PLAYABLE.length))).toBeNull();
  });

  it("keeps the first of two draws of one date made at once", async () => {
    const date = dayDate(TODAY);
    const [first, second] = await Promise.all([findOrDrawDaily(db, date, inTurn([0])), findOrDrawDaily(db, date, inTurn([0.99]))]);
    expect(first).toBe(second);
    const dailies = await db.prepare("SELECT COUNT(*) AS n FROM initials WHERE daily_date = ?").bind(date).first<{ n: number }>();
    expect(dailies!.n).toBe(1);
  });

  it("draws again when another date takes the drawn initials first", async () => {
    const date = dayDate(TODAY);
    const otherDate = dayDate(TODAY + 5);
    // A D1 on which, just before this draw marks its initials, another date's draw takes them.
    let batches = 0;
    const racing = {
      prepare: (query: string) => db.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        if (++batches === 2) await setDailyDate("AB", otherDate);
        return db.batch(statements);
      },
    } as unknown as D1Database;
    const drawn = await findOrDrawDaily(racing, date, inTurn([0]));
    expect(drawn).not.toBeNull();
    expect(drawn).not.toBe("AB");
    expect(await dailyDateOf(drawn!)).toBe(date);
    expect(await dailyDateOf("AB")).toBe(otherDate);
  });

  it("is none while nothing is playable, and is drawn once something is", async () => {
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN + 1);
    expect(await findOrDrawDaily(db, dayDate(TODAY))).toBeNull();
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN);
    expect(PLAYABLE).toContain(await findOrDrawDaily(db, dayDate(TODAY)));
  });

  it("is drawn from the days' dates on their own: a date two days on draws its own initials", async () => {
    const today = await findOrDrawDaily(db, dayDate(TODAY));
    const later = await findOrDrawDaily(db, dayDate(TODAY + 2));
    expect(later).not.toBe(today);
  });
});

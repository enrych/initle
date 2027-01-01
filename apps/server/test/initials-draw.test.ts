// Drawing a game's initials (#272): playable by the owner's settings as they are at the draw, at random, and a Daily's
// drawn once per date, from initials never a Daily while there are any, in the pool of its day of the week (#317). A
// room's or Solo's within the letters picked, from the letters offered (#279).
import { type LettersRange, PICKABLE_LETTERS, dateDay, dayDate, dayNumber } from "@initle/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawInitials, findOrDrawDaily } from "../src/names/initials-draw";
import { OFFERED_LETTERS_TTL_MS, findOfferedLetters } from "../src/names/offered-letters";
import { addEntity, db, setDaily, setSetting } from "./helpers";
import { seededRandom } from "./synthetic-entities";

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

/** The dates `initials` are the Daily of, earliest first. */
const dailyDatesOf = async (initials: string) =>
  (await db.prepare("SELECT d.daily_date FROM dailies d JOIN initials i ON i.id = d.initials_id WHERE i.initials = ? ORDER BY d.daily_date").bind(initials).all<{ daily_date: string }>()).results.map(
    (row) => row.daily_date,
  );
/** A random source that returns `values` in turn. */
const inTurn = (values: number[]) => {
  let k = 0;
  return () => values[k++ % values.length]!;
};

const PLAYABLE = ["AB", "CD", "EF", "GH"];

type DailyPoolSettings = { minLetters: number; maxLetters: number; minWellKnown: number; maxWellKnown: number | null };

async function setDailyPool(difficulty: "easy" | "hard", pool: DailyPoolSettings) {
  await setSetting(`daily_${difficulty}_min_letters`, pool.minLetters);
  await setSetting(`daily_${difficulty}_max_letters`, pool.maxLetters);
  await setSetting(`daily_${difficulty}_min_well_known`, pool.minWellKnown);
  await setSetting(`daily_${difficulty}_max_well_known`, pool.maxWellKnown);
}

/** The initials a draw of `count` drew, failing the test when it drew none. */
async function drawn(count: number, random?: () => number, letters: LettersRange = PICKABLE_LETTERS): Promise<string[]> {
  const draw = await drawInitials(db, count, letters, NOW, random);
  if (draw.result !== "drawn") throw new Error("Nothing was drawn");
  return draw.initials;
}

beforeEach(async () => {
  await setSetting("well_known_min_views", 100_000);
  await setSetting("playable_min_well_known", MIN_WELL_KNOWN);
  await setDailyPool("easy", { minLetters: 1, maxLetters: 2, minWellKnown: MIN_WELL_KNOWN, maxWellKnown: null });
  await setDailyPool("hard", { minLetters: 2, maxLetters: 3, minWellKnown: MIN_WELL_KNOWN, maxWellKnown: null });
  await setSetting("daily_hard_weekdays", []);
  for (const initials of PLAYABLE) await addEntitiesFitting(initials, MIN_WELL_KNOWN, WELL_KNOWN);
});

// One database for the whole file: each test starts from no names data.
afterEach(async () => {
  await db.batch([db.prepare("DELETE FROM dailies"), db.prepare("DELETE FROM entity_aliases"), db.prepare("DELETE FROM entities"), db.prepare("DELETE FROM initials")]);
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
    for (let game = 0; game < 10; game++) expect(await drawInitials(db, PLAYABLE.length, PICKABLE_LETTERS, NOW)).toMatchObject({ result: "drawn", initials: expect.not.arrayContaining(["IJ", "KL"]) });
    expect(await drawInitials(db, PLAYABLE.length + 1, PICKABLE_LETTERS, NOW)).toEqual({ result: "not-ready" });
  });

  it("counts an entity once however many of its aliases fit", async () => {
    await addEntity("Mno Pqr", WELL_KNOWN, ["Mnop Pqrs", "Mn Pq"]);
    await addEntity("Mnx Pqx", WELL_KNOWN);
    expect(await drawInitials(db, PLAYABLE.length + 1, PICKABLE_LETTERS, NOW)).toEqual({ result: "not-ready" });
    await addEntity("Mny Pqy", WELL_KNOWN);
    expect(await drawInitials(db, PLAYABLE.length + 1, PICKABLE_LETTERS, NOW)).toMatchObject({ result: "drawn", initials: expect.arrayContaining(["MP"]) });
  });

  it("follows the settings as they are at the draw", async () => {
    await addEntitiesFitting("IJ", MIN_WELL_KNOWN, OBSCURE);
    expect(await drawInitials(db, PLAYABLE.length + 1, PICKABLE_LETTERS, NOW)).toEqual({ result: "not-ready" });
    await setSetting("well_known_min_views", OBSCURE);
    expect(await drawInitials(db, PLAYABLE.length + 1, PICKABLE_LETTERS, NOW)).toMatchObject({ result: "drawn" });
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN + 1);
    expect(await drawInitials(db, 1, PICKABLE_LETTERS, NOW)).toEqual({ result: "not-ready" });
  });

  it("refuses a setting outside its limits instead of drawing", async () => {
    await setSetting("playable_min_well_known", 0);
    await expect(drawInitials(db, 1, PICKABLE_LETTERS, NOW)).rejects.toThrow(/playable_min_well_known/);
    await setSetting("playable_min_well_known", "15");
    await expect(drawInitials(db, 1, PICKABLE_LETTERS, NOW)).rejects.toThrow(/playable_min_well_known/);
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN);
    await setSetting("well_known_min_views", -1);
    await expect(drawInitials(db, 1, PICKABLE_LETTERS, NOW)).rejects.toThrow(/well_known_min_views/);
  });

  it("is not ready when nothing is playable", async () => {
    await db.batch([db.prepare("DELETE FROM entity_aliases"), db.prepare("DELETE FROM entities"), db.prepare("DELETE FROM initials")]);
    expect(await drawInitials(db, 1, PICKABLE_LETTERS, NOW)).toEqual({ result: "not-ready" });
  });

  it("draws in the order the random source decides: any playable initials can come first", async () => {
    const firsts = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) firsts.add((await drawn(1, seededRandom(seed)))[0]!);
    expect([...firsts].sort()).toEqual(PLAYABLE);
  });

  it("draws only initials with as many letters as picked", async () => {
    for (const initials of ["A", "B", "XYZ", "WXYZ"]) await addEntitiesFitting(initials, MIN_WELL_KNOWN, WELL_KNOWN);
    for (let game = 0; game < 5; game++) {
      expect((await drawn(2, undefined, { min: 1, max: 1 })).sort()).toEqual(["A", "B"]);
      expect(await drawn(1, undefined, { min: 3, max: 3 })).toEqual(["XYZ"]);
      expect((await drawn(5, undefined, { min: 2, max: 3 })).sort()).toEqual([...PLAYABLE, "XYZ"]);
      expect((await drawn(7, undefined, PICKABLE_LETTERS)).sort()).toEqual(["A", "B", ...PLAYABLE, "XYZ"].sort());
    }
  });

  it("is not ready when the letters picked have too few playable initials", async () => {
    await addEntitiesFitting("A", MIN_WELL_KNOWN, WELL_KNOWN);
    expect(await drawInitials(db, 1, { min: 1, max: 1 }, NOW)).toEqual({ result: "drawn", initials: ["A"] });
    expect(await drawInitials(db, 2, { min: 1, max: 1 }, NOW)).toEqual({ result: "not-ready" });
    expect(await drawInitials(db, 1, { min: 3, max: 3 }, NOW)).toEqual({ result: "not-ready" });
  });

  it("never draws a Daily's initials from the earliest date in use on, but may a Daily long past", async () => {
    await setDaily(dayDate(TODAY + 1), "AB");
    await setDaily(dayDate(TODAY - 1), "CD");
    await setDaily(dayDate(TODAY - 2), "EF");
    for (let game = 0; game < 10; game++) expect((await drawn(2)).sort()).toEqual(["EF", "GH"]);
  });

  it("never draws initials long past as a Daily that are also a Daily to come", async () => {
    await setDaily(dayDate(TODAY - 30), "AB");
    await setDaily(dayDate(TODAY + 30), "AB");
    for (let game = 0; game < 10; game++) expect(await drawn(3)).not.toContain("AB");
  });
});

describe("a Daily's draw", () => {
  it("draws playable initials once for a date and keeps them", async () => {
    const date = dayDate(TODAY);
    const drawn = await findOrDrawDaily(db, date);
    expect(PLAYABLE).toContain(drawn);
    expect(await dailyDatesOf(drawn!)).toEqual([date]);
    for (let ask = 0; ask < 5; ask++) expect(await findOrDrawDaily(db, date)).toBe(drawn);
  });

  it("draws initials never a Daily while there are any, then any playable initials", async () => {
    const drawn = [];
    for (let k = 0; k < PLAYABLE.length; k++) drawn.push(await findOrDrawDaily(db, dayDate(TODAY + k)));
    expect(drawn.sort()).toEqual(PLAYABLE);
    const again = await findOrDrawDaily(db, dayDate(TODAY + PLAYABLE.length));
    expect(PLAYABLE).toContain(again);
    expect(await dailyDatesOf(again!)).toHaveLength(2);
  });

  it("never draws initials the owner made the Daily of a later date", async () => {
    for (const [k, initials] of ["AB", "CD", "EF"].entries()) await setDaily(dayDate(TODAY + 10 + k), initials);
    expect(await findOrDrawDaily(db, dayDate(TODAY), inTurn([0]))).toBe("GH");
  });

  it("keeps the owner's initials for a date: a date with its Daily is never drawn, playable initials or not", async () => {
    await addEntitiesFitting("XY", 1, OBSCURE);
    await setDaily(dayDate(TODAY), "XY");
    expect(await findOrDrawDaily(db, dayDate(TODAY))).toBe("XY");
    expect(await dailyDatesOf("XY")).toEqual([dayDate(TODAY)]);
  });

  it("may be the same initials on several dates, as the owner wrote them", async () => {
    await setDaily(dayDate(TODAY), "AB");
    await setDaily(dayDate(TODAY + 365), "AB");
    expect(await findOrDrawDaily(db, dayDate(TODAY))).toBe("AB");
    expect(await findOrDrawDaily(db, dayDate(TODAY + 365))).toBe("AB");
  });

  it("keeps the first of two draws of one date made at once", async () => {
    const date = dayDate(TODAY);
    const [first, second] = await Promise.all([findOrDrawDaily(db, date, inTurn([0])), findOrDrawDaily(db, date, inTurn([0.99]))]);
    expect(first).toBe(second);
    const dailies = await db.prepare("SELECT COUNT(*) AS n FROM dailies WHERE daily_date = ?").bind(date).first<{ n: number }>();
    expect(dailies!.n).toBe(1);
  });

  it("answers the date's Daily written by another draw between its read and its write", async () => {
    const date = dayDate(TODAY);
    // A D1 on which, just before this draw writes the date's Daily, another draw of the date writes GH.
    const racing = {
      prepare: (query: string) => db.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        await setDaily(date, "GH");
        return db.batch(statements);
      },
    } as unknown as D1Database;
    expect(await findOrDrawDaily(racing, date, inTurn([0]))).toBe("GH");
    expect(await dailyDatesOf("GH")).toEqual([date]);
  });

  it("is none while nothing is playable, and is drawn once something is", async () => {
    await setSetting("daily_easy_min_well_known", MIN_WELL_KNOWN + 1);
    expect(await findOrDrawDaily(db, dayDate(TODAY))).toBeNull();
    await setSetting("daily_easy_min_well_known", MIN_WELL_KNOWN);
    expect(PLAYABLE).toContain(await findOrDrawDaily(db, dayDate(TODAY)));
  });

  it("is drawn from the days' dates on their own: a date two days on draws its own initials", async () => {
    const today = await findOrDrawDaily(db, dayDate(TODAY));
    const later = await findOrDrawDaily(db, dayDate(TODAY + 2));
    expect(later).not.toBe(today);
  });
});

describe("a Daily's difficulty by its day of the week", () => {
  const MONDAY = dateDay("2027-03-08");
  const SATURDAY = dateDay("2027-03-13");
  /** One or two letters, five or more well known. */
  const EASY = ["A", "QR"];
  /** Two or three letters, three or four well known. */
  const HARD = [...PLAYABLE, "XYZ"].sort();

  beforeEach(async () => {
    await setDailyPool("easy", { minLetters: 1, maxLetters: 2, minWellKnown: 5, maxWellKnown: null });
    await setDailyPool("hard", { minLetters: 2, maxLetters: 3, minWellKnown: 3, maxWellKnown: 4 });
    await setSetting("daily_hard_weekdays", ["sat", "sun"]);
    await addEntitiesFitting("A", 5, WELL_KNOWN);
    await addEntitiesFitting("QR", 6, WELL_KNOWN);
    await addEntitiesFitting("XYZ", 3, WELL_KNOWN);
  });

  /** The Dailies drawn for `days`, in order. */
  const drawnFor = async (days: number[]) => {
    const drawn = [];
    for (const day of days) drawn.push(await findOrDrawDaily(db, dayDate(day)));
    return drawn;
  };

  it("draws an easy day's Daily from the easy pool only: its letters, and at least its well-known minimum", async () => {
    expect((await drawnFor([MONDAY, MONDAY + 1])).sort()).toEqual(EASY);
  });

  it("draws a hard day's Daily from the hard pool only: its letters, and its well-known minimum to maximum", async () => {
    const weekends = [SATURDAY, SATURDAY + 1, SATURDAY + 7, SATURDAY + 8, SATURDAY + 14];
    expect((await drawnFor(weekends)).sort()).toEqual(HARD);
  });

  it("reuses initials of the day's own pool once all of them have been Dailies", async () => {
    await drawnFor([MONDAY, MONDAY + 1]);
    const [reused] = await drawnFor([MONDAY + 2]);
    expect(EASY).toContain(reused);
    expect(await dailyDatesOf(reused!)).toHaveLength(2);
    expect(HARD).toContain((await drawnFor([SATURDAY]))[0]);
  });

  it("keeps a date's Daily from another pool: the draw never replaces a date's row", async () => {
    await setDaily(dayDate(SATURDAY), "A");
    await setDaily(dayDate(MONDAY), "XYZ");
    expect(await drawnFor([SATURDAY, MONDAY])).toEqual(["A", "XYZ"]);
  });

  it("makes every day easy while no weekday is hard", async () => {
    await setSetting("daily_hard_weekdays", []);
    expect((await drawnFor([SATURDAY, SATURDAY + 1])).sort()).toEqual(EASY);
  });

  it("follows the pools' settings as they are at the draw", async () => {
    await setDailyPool("hard", { minLetters: 1, maxLetters: 1, minWellKnown: 5, maxWellKnown: 5 });
    expect(await drawnFor([SATURDAY])).toEqual(["A"]);
  });

  it("is none on a day whose pool has no playable initials, with no other pool drawn instead", async () => {
    await setDailyPool("hard", { minLetters: 3, maxLetters: 3, minWellKnown: 10, maxWellKnown: null });
    expect(await drawnFor([SATURDAY])).toEqual([null]);
  });

  it.each([
    ["daily_easy_min_letters", 3, /daily_easy_min_letters/],
    ["daily_hard_min_well_known", 5, /daily_hard_min_well_known/],
    ["daily_hard_max_letters", 4, /daily_hard_max_letters/],
    ["daily_easy_min_letters", 0, /daily_easy_min_letters/],
    ["daily_hard_max_well_known", 0, /daily_hard_max_well_known/],
    ["daily_easy_max_well_known", "150", /daily_easy_max_well_known/],
    ["daily_hard_weekdays", ["sat", "sunday"], /daily_hard_weekdays/],
    ["daily_hard_weekdays", "sat,sun", /daily_hard_weekdays/],
  ])("refuses %s of %j instead of drawing", async (name, value, error) => {
    await setSetting(name, value);
    await expect(findOrDrawDaily(db, dayDate(MONDAY))).rejects.toThrow(error);
  });
});

describe("the letters offered", () => {
  /** A clock that only moves on, from test to test: an answer kept by an earlier test is never fresh again. */
  let clock = NOW;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The letters offered once any earlier answer has expired: what the names data and settings offer now. */
  async function offeredNow() {
    clock += OFFERED_LETTERS_TTL_MS;
    vi.setSystemTime(clock);
    return findOfferedLetters(db);
  }

  it("range from the fewest to the most letters any playable initials have", async () => {
    expect(await offeredNow()).toEqual({ min: 2, max: 2 });
    await addEntitiesFitting("XYZ", MIN_WELL_KNOWN, WELL_KNOWN);
    expect(await offeredNow()).toEqual({ min: 2, max: 3 });
    await addEntitiesFitting("A", MIN_WELL_KNOWN, WELL_KNOWN);
    expect(await offeredNow()).toEqual({ min: 1, max: 3 });
  });

  it("never range past the letters a pick can have, nor count initials that aren't playable", async () => {
    await addEntitiesFitting("WXYZ", MIN_WELL_KNOWN, WELL_KNOWN);
    await addEntitiesFitting("A", MIN_WELL_KNOWN - 1, WELL_KNOWN);
    await addEntitiesFitting("XYZ", MIN_WELL_KNOWN, OBSCURE);
    expect(await offeredNow()).toEqual({ min: 2, max: 2 });
  });

  it("are none while nothing is playable", async () => {
    await setSetting("playable_min_well_known", MIN_WELL_KNOWN + 1);
    expect(await offeredNow()).toBeNull();
  });

  it("follow the settings as soon as they change", async () => {
    await addEntitiesFitting("XYZ", MIN_WELL_KNOWN, OBSCURE);
    expect(await offeredNow()).toEqual({ min: 2, max: 2 });
    await setSetting("well_known_min_views", OBSCURE);
    expect(await findOfferedLetters(db)).toEqual({ min: 2, max: 3 });
  });

  it("are kept a while: a change to the names data shows once they expire", async () => {
    expect(await offeredNow()).toEqual({ min: 2, max: 2 });
    await addEntitiesFitting("A", MIN_WELL_KNOWN, WELL_KNOWN);
    expect(await findOfferedLetters(db)).toEqual({ min: 2, max: 2 });
    expect(await offeredNow()).toEqual({ min: 1, max: 2 });
  });
});

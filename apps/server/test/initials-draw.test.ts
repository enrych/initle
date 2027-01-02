// Drawing a game's initials (#272): playable by the owner's settings as they are at the draw, at random, and a Daily's
// drawn once per date, from initials never a Daily while there are any, at the levels of its day of the week (#317). A
// room's or Solo's at the difficulty levels picked (#339).
import { DIFFICULTY_LEVELS, type DifficultyLevel, dateDay, dayDate, dayNumber } from "@initle/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { drawInitials, findOrDrawDaily } from "../src/names/initials-draw";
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

/** Impossible initials: MIN_WELL_KNOWN well-known entities each. */
const PLAYABLE = ["AB", "CD", "EF", "GH"];

/** Each level's well-known entities here, the lowest from MIN_WELL_KNOWN: low, so a test adds few entities. */
const LEVEL_RANGES: Record<DifficultyLevel, { min: number; max: number | null }> = {
  impossible: { min: MIN_WELL_KNOWN, max: 4 },
  hard: { min: 5, max: 6 },
  medium: { min: 7, max: 8 },
  easy: { min: 9, max: null },
};

async function setLevel(level: DifficultyLevel, range: { min: number; max: number | null }) {
  await setSetting(`level_${level}_min_well_known`, range.min);
  await setSetting(`level_${level}_max_well_known`, range.max);
}

/** The initials a draw of `count` at `levels` drew, failing the test when it drew none. */
async function drawn(count: number, random?: () => number, levels: readonly DifficultyLevel[] = DIFFICULTY_LEVELS): Promise<string[]> {
  const draw = await drawInitials(db, count, levels, NOW, random);
  if (draw.result !== "drawn") throw new Error("Nothing was drawn");
  return draw.initials;
}

beforeEach(async () => {
  await setSetting("well_known_min_views", 100_000);
  for (const level of DIFFICULTY_LEVELS) await setLevel(level, LEVEL_RANGES[level]);
  await setSetting("daily_easy_levels", DIFFICULTY_LEVELS);
  await setSetting("daily_hard_levels", DIFFICULTY_LEVELS);
  await setSetting("daily_hard_weekdays", []);
  for (const initials of PLAYABLE) await addEntitiesFitting(initials, MIN_WELL_KNOWN, WELL_KNOWN);
});

/** The migration's levels: every test file after this one reads them. */
const MIGRATED_LEVELS: Record<DifficultyLevel, { min: number; max: number | null }> = {
  easy: { min: 150, max: null },
  medium: { min: 50, max: 149 },
  hard: { min: 15, max: 49 },
  impossible: { min: 5, max: 14 },
};

// One database for the whole file: each test starts from no names data.
afterEach(async () => {
  await db.batch([db.prepare("DELETE FROM dailies"), db.prepare("DELETE FROM entity_aliases"), db.prepare("DELETE FROM entities"), db.prepare("DELETE FROM initials")]);
  await setSetting("well_known_min_views", 100_000);
  for (const level of DIFFICULTY_LEVELS) await setLevel(level, MIGRATED_LEVELS[level]);
  await setSetting("daily_easy_levels", ["easy"]);
  await setSetting("daily_hard_levels", ["medium", "hard"]);
});

describe("a game's draw", () => {
  it("is as many different playable initials as asked for", async () => {
    const initials = await drawn(3);
    expect(new Set(initials).size).toBe(3);
    for (const one of initials) expect(PLAYABLE).toContain(one);
  });

  it("never draws initials with fewer well-known entities than the lowest level's minimum", async () => {
    await addEntitiesFitting("IJ", MIN_WELL_KNOWN - 1, WELL_KNOWN);
    await addEntitiesFitting("IJ", 5, OBSCURE);
    await addEntitiesFitting("KL", 5, null);
    for (let game = 0; game < 10; game++) expect(await drawInitials(db, PLAYABLE.length, DIFFICULTY_LEVELS, NOW)).toMatchObject({ result: "drawn", initials: expect.not.arrayContaining(["IJ", "KL"]) });
    expect(await drawInitials(db, PLAYABLE.length + 1, DIFFICULTY_LEVELS, NOW)).toEqual({ result: "not-ready" });
  });

  it("counts an entity once however many of its aliases fit", async () => {
    await addEntity("Mno Pqr", WELL_KNOWN, ["Mnop Pqrs", "Mn Pq"]);
    await addEntity("Mnx Pqx", WELL_KNOWN);
    expect(await drawInitials(db, PLAYABLE.length + 1, DIFFICULTY_LEVELS, NOW)).toEqual({ result: "not-ready" });
    await addEntity("Mny Pqy", WELL_KNOWN);
    expect(await drawInitials(db, PLAYABLE.length + 1, DIFFICULTY_LEVELS, NOW)).toMatchObject({ result: "drawn", initials: expect.arrayContaining(["MP"]) });
  });

  it("draws by the initials' stored count alone, never counting their aliases", async () => {
    await db.prepare("INSERT INTO initials (initials, well_known_count) VALUES ('NO', ?)").bind(MIN_WELL_KNOWN).run();
    await db.prepare("UPDATE initials SET well_known_count = 0 WHERE initials = 'AB'").run();
    const drawnEver = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) for (const one of await drawn(PLAYABLE.length, seededRandom(seed))) drawnEver.add(one);
    expect([...drawnEver].sort()).toEqual(["CD", "EF", "GH", "NO"]);
  });

  it("follows the settings as they are at the draw", async () => {
    await addEntitiesFitting("IJ", MIN_WELL_KNOWN, OBSCURE);
    expect(await drawInitials(db, PLAYABLE.length + 1, DIFFICULTY_LEVELS, NOW)).toEqual({ result: "not-ready" });
    await setSetting("well_known_min_views", OBSCURE);
    expect(await drawInitials(db, PLAYABLE.length + 1, DIFFICULTY_LEVELS, NOW)).toMatchObject({ result: "drawn" });
    await setLevel("impossible", { min: MIN_WELL_KNOWN + 1, max: 4 });
    expect(await drawInitials(db, 1, DIFFICULTY_LEVELS, NOW)).toEqual({ result: "not-ready" });
    await setLevel("hard", { min: MIN_WELL_KNOWN, max: 6 });
    expect((await drawn(PLAYABLE.length + 1, undefined, ["hard"])).sort()).toEqual([...PLAYABLE, "IJ"]);
  });

  it.each([
    ["level_impossible_min_well_known", 0, /level_impossible_min_well_known/],
    ["level_easy_min_well_known", "15", /level_easy_min_well_known/],
    ["level_hard_min_well_known", 7, /level_hard_min_well_known/],
    ["level_medium_max_well_known", 0, /level_medium_max_well_known/],
    ["well_known_min_views", -1, /well_known_min_views/],
  ])("refuses %s of %j instead of drawing", async (name, value, error) => {
    await setSetting(name, value);
    await expect(drawInitials(db, 1, DIFFICULTY_LEVELS, NOW)).rejects.toThrow(error);
  });

  it("is not ready when nothing is playable", async () => {
    await db.batch([db.prepare("DELETE FROM entity_aliases"), db.prepare("DELETE FROM entities"), db.prepare("DELETE FROM initials")]);
    expect(await drawInitials(db, 1, DIFFICULTY_LEVELS, NOW)).toEqual({ result: "not-ready" });
    expect(await drawInitials(db, 1, ["impossible"], NOW)).toEqual({ result: "too-few-at-levels" });
  });

  it("draws in the order the random source decides: any playable initials can come first", async () => {
    const firsts = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) firsts.add((await drawn(1, seededRandom(seed)))[0]!);
    expect([...firsts].sort()).toEqual(PLAYABLE);
  });

  describe("at the levels picked", () => {
    beforeEach(async () => {
      await addEntitiesFitting("XYZ", 9, WELL_KNOWN);
      await addEntitiesFitting("Q", 8, WELL_KNOWN);
      await addEntitiesFitting("RS", 7, WELL_KNOWN);
      await addEntitiesFitting("TUV", 6, WELL_KNOWN);
      await addEntitiesFitting("W", 5, WELL_KNOWN);
      await addEntitiesFitting("WXYZ", 9, WELL_KNOWN);
    });

    it("draws each level's initials only, whatever their letters: those with a well-known count in its range", async () => {
      for (let game = 0; game < 5; game++) {
        expect(await drawn(1, undefined, ["easy"])).toEqual(["XYZ"]);
        expect((await drawn(2, undefined, ["medium"])).sort()).toEqual(["Q", "RS"]);
        expect((await drawn(2, undefined, ["hard"])).sort()).toEqual(["TUV", "W"]);
        expect((await drawn(4, undefined, ["impossible"])).sort()).toEqual(PLAYABLE);
      }
    });

    it("draws from the levels picked together, next to each other or not", async () => {
      for (let game = 0; game < 5; game++) {
        expect((await drawn(5, undefined, ["easy", "impossible"])).sort()).toEqual([...PLAYABLE, "XYZ"]);
        expect((await drawn(4, undefined, ["medium", "hard"])).sort()).toEqual(["Q", "RS", "TUV", "W"]);
        expect((await drawn(9, undefined, DIFFICULTY_LEVELS)).sort()).toEqual([...PLAYABLE, "Q", "RS", "TUV", "W", "XYZ"].sort());
      }
    });

    it("never draws initials of more than three letters", async () => {
      expect(await drawInitials(db, 2, ["easy"], NOW)).toEqual({ result: "too-few-at-levels" });
    });

    it("has too few at the levels picked when they have fewer playable initials than asked for", async () => {
      expect(await drawInitials(db, 3, ["medium"], NOW)).toEqual({ result: "too-few-at-levels" });
      expect(await drawInitials(db, 10, DIFFICULTY_LEVELS, NOW)).toEqual({ result: "not-ready" });
    });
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
    await setSetting("daily_easy_levels", ["easy"]);
    expect(await findOrDrawDaily(db, dayDate(TODAY))).toBeNull();
    await setSetting("daily_easy_levels", ["impossible"]);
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
  /** Easy initials, of one letter and of three. */
  const EASY = ["A", "XYZ"];
  /** Medium and hard initials. */
  const HARD = ["QR", "STU"];

  beforeEach(async () => {
    await setSetting("daily_easy_levels", ["easy"]);
    await setSetting("daily_hard_levels", ["medium", "hard"]);
    await setSetting("daily_hard_weekdays", ["sat", "sun"]);
    await addEntitiesFitting("A", 9, WELL_KNOWN);
    await addEntitiesFitting("XYZ", 10, WELL_KNOWN);
    await addEntitiesFitting("QR", 7, WELL_KNOWN);
    await addEntitiesFitting("STU", 5, WELL_KNOWN);
  });

  /** The Dailies drawn for `days`, in order. */
  const drawnFor = async (days: number[]) => {
    const drawn = [];
    for (const day of days) drawn.push(await findOrDrawDaily(db, dayDate(day)));
    return drawn;
  };

  it("draws an easy day's Daily at the easy days' levels only", async () => {
    expect((await drawnFor([MONDAY, MONDAY + 1])).sort()).toEqual(EASY);
  });

  it("draws a hard day's Daily at the hard days' levels only", async () => {
    expect((await drawnFor([SATURDAY, SATURDAY + 1])).sort()).toEqual(HARD);
  });

  it("reuses initials of the day's own levels once all of them have been Dailies", async () => {
    await drawnFor([MONDAY, MONDAY + 1]);
    const [reused] = await drawnFor([MONDAY + 2]);
    expect(EASY).toContain(reused);
    expect(await dailyDatesOf(reused!)).toHaveLength(2);
    expect(HARD).toContain((await drawnFor([SATURDAY]))[0]);
  });

  it("keeps a date's Daily of other levels: the draw never replaces a date's row", async () => {
    await setDaily(dayDate(SATURDAY), "A");
    await setDaily(dayDate(MONDAY), "QR");
    expect(await drawnFor([SATURDAY, MONDAY])).toEqual(["A", "QR"]);
  });

  it("makes every day easy while no weekday is hard", async () => {
    await setSetting("daily_hard_weekdays", []);
    expect((await drawnFor([SATURDAY, SATURDAY + 1])).sort()).toEqual(EASY);
  });

  it("follows the days' levels and the levels' ranges as they are at the draw", async () => {
    await setSetting("daily_hard_levels", ["hard"]);
    expect(await drawnFor([SATURDAY])).toEqual(["STU"]);
    await setLevel("hard", { min: 9, max: 9 });
    expect(await drawnFor([SATURDAY + 1])).toEqual(["A"]);
  });

  it("is none on a day whose levels have no playable initials, with no other level drawn instead", async () => {
    await setSetting("daily_hard_levels", ["impossible"]);
    await setLevel("impossible", { min: 20, max: 30 });
    expect(await drawnFor([SATURDAY])).toEqual([null]);
  });

  it.each([
    ["daily_easy_levels", [], /daily_easy_levels/],
    ["daily_hard_levels", ["medium", "extreme"], /daily_hard_levels/],
    ["daily_hard_levels", ["hard", "hard"], /daily_hard_levels/],
    ["daily_easy_levels", "easy", /daily_easy_levels/],
    ["daily_hard_weekdays", ["sat", "sunday"], /daily_hard_weekdays/],
    ["daily_hard_weekdays", "sat,sun", /daily_hard_weekdays/],
  ])("refuses %s of %j instead of drawing", async (name, value, error) => {
    await setSetting(name, value);
    await expect(findOrDrawDaily(db, dayDate(MONDAY))).rejects.toThrow(error);
  });
});

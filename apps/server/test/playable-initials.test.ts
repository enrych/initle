// Playable initials (#191): which initials are served, and a game's random draw from them, on the dev seed of real
// names plus the made-up names each test adds.
import { DAY_MS, HOUR_MS, dayDate, dayNumber } from "@initle/core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { drawInitials } from "../src/names/initials-draw";
import { rebuildPlayableInitialsIfAsked } from "../src/names/playable-initials";
import { addName, countingDb, db, loadNamesSeed } from "./helpers";

const NOW = 1_800_000_000_000;
const FIRST_MADE_UP_WIKIDATA_ID = 2_000_000_000;
let wikidataId = FIRST_MADE_UP_WIKIDATA_ID;

type Playable = { initials: string; well_known: number; total: number; draw_number: number };
const playable = () => db.prepare("SELECT * FROM playable_initials ORDER BY draw_number").all<Playable>().then((r) => r.results);
const settings = () => db.prepare("SELECT well_known_fame, min_well_known, playable_rebuilt_at AS rebuilt_at FROM name_settings").first<{ well_known_fame: number; min_well_known: number; rebuilt_at: number | null }>();
const setSettings = (wellKnownFame: number, minWellKnown: number) => db.prepare("UPDATE name_settings SET well_known_fame = ?, min_well_known = ?").bind(wellKnownFame, minWellKnown).run();

/** A database whose first batch (the rebuild's swap) comes after the owner changed a setting. */
function changingSettingsBeforeTheBatch(real: D1Database): D1Database {
  return {
    prepare: (query: string) => real.prepare(query),
    batch: async (statements: D1PreparedStatement[]) => {
      await setSettings(100_000, 17);
      return real.batch(statements);
    },
  } as unknown as D1Database;
}

/** A database whose playable initials shrink to their first `keep` right after the first read of them; `reads` counts the reads. */
function shrinkingPoolAfterTheFirstRead(real: D1Database, keep: number) {
  const reads = { n: 0 };
  const shrinkAfterFirst = async <T>(read: Promise<T>): Promise<T> => {
    const result = await read;
    if (++reads.n === 1) await real.prepare("DELETE FROM playable_initials WHERE draw_number > ?").bind(keep).run();
    return result;
  };
  const realOf = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = { bind: (...values: unknown[]) => wrap(statement.bind(...values)), raw: () => shrinkAfterFirst(statement.raw()), all: () => shrinkAfterFirst(statement.all()) };
    realOf.set(wrapped, statement);
    return wrapped as unknown as D1PreparedStatement;
  };
  const batch = (statements: D1PreparedStatement[]) => shrinkAfterFirst(real.batch(statements.map((statement) => realOf.get(statement)!)));
  return { db: { prepare: (query: string) => wrap(real.prepare(query)), batch } as unknown as D1Database, reads };
}

/** `count` made-up names that all fit `initials`, of `fame`. */
async function addNamesFitting(initials: string, count: number, fame: number) {
  for (let k = 0; k < count; k++) {
    const suffix = String.fromCharCode(97 + (k % 26)).repeat(1 + Math.floor(k / 26));
    await addName(++wikidataId, [...initials].map((letter) => `${letter}${suffix}`).join(" "), fame);
  }
}

beforeAll(loadNamesSeed);

// One database for the whole file: each test leaves the seed and the migration's settings as it found them.
afterEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM playable_initials"),
    db.prepare("UPDATE name_settings SET well_known_fame = 100000, min_well_known = 15, playable_rebuilt_at = NULL"),
    db.prepare("DELETE FROM names WHERE wikidata_id > ?").bind(FIRST_MADE_UP_WIKIDATA_ID),
  ]);
});

describe("the playable initials", () => {
  it("start as 15 names of 100,000 views a year or more, set by the owner in one row", async () => {
    expect(await settings()).toEqual({ well_known_fame: 100_000, min_well_known: 15, rebuilt_at: null });
    await expect(db.prepare("INSERT INTO name_settings (id, well_known_fame, min_well_known) VALUES (2, 1, 1)").run()).rejects.toThrow(/CHECK/);
    await expect(setSettings(100_000, 0)).rejects.toThrow(/CHECK/);
  });

  it("are the initials that enough well-known names fit, with those names and all names counted", async () => {
    expect(await rebuildPlayableInitialsIfAsked(db, NOW)).toBe((await playable()).length);
    const expected = await db
      .prepare(
        `SELECT s.initials, COUNT(DISTINCT CASE WHEN n.fame >= 100000 THEN n.id END) AS well_known, COUNT(DISTINCT n.id) AS total
         FROM name_spellings s JOIN names n ON n.id = s.name_id GROUP BY s.initials HAVING well_known >= 15 ORDER BY s.initials`,
      )
      .all<Omit<Playable, "draw_number">>();
    expect(expected.results.length).toBeGreaterThan(20);
    expect((await playable()).map(({ draw_number, ...counts }) => counts)).toEqual(expected.results);
    expect((await playable()).map((p) => p.draw_number)).toEqual(expected.results.map((_, k) => k + 1));
  });

  it("count a name once, whatever alternate names it has under the initials", async () => {
    await addNamesFitting("QZ", 14, 200_000);
    await addName(++wikidataId, "Quentin Zabar", 200_000, ["Quent Zabar", "Q Zabar"]);
    await addNamesFitting("QZ", 3, 500);
    await rebuildPlayableInitialsIfAsked(db, NOW);
    expect((await playable()).find((p) => p.initials === "QZ")).toMatchObject({ well_known: 15, total: 18 });
  });

  it("leave out initials one well-known name short", async () => {
    await addNamesFitting("QZ", 14, 200_000);
    await addNamesFitting("QZ", 30, 99_999);
    await rebuildPlayableInitialsIfAsked(db, NOW);
    expect((await playable()).map((p) => p.initials)).not.toContain("QZ");
  });

  it("have no limit on the number of letters", async () => {
    await addNamesFitting("QZXQZXQ", 15, 200_000);
    await rebuildPlayableInitialsIfAsked(db, NOW);
    expect((await playable()).find((p) => p.initials === "QZXQZXQ")).toMatchObject({ well_known: 15, total: 15 });
  });

  it("follow the owner's settings at the next run, without a deploy", async () => {
    const atStart = await rebuildPlayableInitialsIfAsked(db, NOW);
    expect(await rebuildPlayableInitialsIfAsked(db, NOW + HOUR_MS)).toBeNull();
    await setSettings(1_000_000, 15);
    const famousOnly = await rebuildPlayableInitialsIfAsked(db, NOW + 2 * HOUR_MS);
    expect(famousOnly).toBeLessThan(atStart!);
    expect(await playable()).toHaveLength(famousOnly!);
  });

  it("are kept, and asked for again at the next run, when a rebuild finds none, as before or during an import", async () => {
    const before = await rebuildPlayableInitialsIfAsked(db, NOW);
    await db.prepare("UPDATE name_settings SET playable_rebuilt_at = NULL").run();
    await db.prepare("DELETE FROM names").run();
    try {
      expect(await rebuildPlayableInitialsIfAsked(db, NOW + HOUR_MS)).toBe(0);
      expect(await playable()).toHaveLength(before!);
      expect((await settings())!.rebuilt_at).toBeNull();
    } finally {
      await loadNamesSeed();
    }
    expect(await rebuildPlayableInitialsIfAsked(db, NOW + 2 * HOUR_MS)).toBe(before);
    expect((await settings())!.rebuilt_at).toBe(NOW + 2 * HOUR_MS);
  });

  it("are rebuilt only when asked: never as time passes, and when an import clears playable_rebuilt_at", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    expect((await settings())!.rebuilt_at).toBe(NOW);
    await addNamesFitting("QZ", 15, 200_000);
    expect(await rebuildPlayableInitialsIfAsked(db, NOW + 365 * DAY_MS)).toBeNull();
    expect((await playable()).map((p) => p.initials)).not.toContain("QZ");

    await db.prepare("UPDATE name_settings SET playable_rebuilt_at = NULL").run();
    expect(await rebuildPlayableInitialsIfAsked(db, NOW + 366 * DAY_MS)).not.toBeNull();
    expect((await playable()).map((p) => p.initials)).toContain("QZ");
    expect((await settings())!.rebuilt_at).toBe(NOW + 366 * DAY_MS);
  });

  it("keep a setting the owner changes during a rebuild asked for", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    await setSettings(100_000, 16);
    await rebuildPlayableInitialsIfAsked(changingSettingsBeforeTheBatch(db), NOW + HOUR_MS);
    expect((await settings())!.rebuilt_at).toBeNull();
  });

  it("take one D1 trip when no rebuild is asked for", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const { db: counted, trips } = countingDb(db);
    await rebuildPlayableInitialsIfAsked(counted, NOW + 1);
    expect(trips.n).toBe(1);
  });
});

describe("a game's draw of initials", () => {
  /** A random source that gives `numbers` in turn, then starts again. */
  function inTurn(numbers: readonly number[]) {
    let next = 0;
    return () => numbers[next++ % numbers.length]!;
  }

  /** The initials whose draw number a random number in [0, 1) lands on, of `pool` playable ones. */
  const landsOn = (pool: readonly Playable[], random: number) => pool[Math.floor(random * pool.length)]!.initials;

  it("is exactly that many different playable initials, in the order drawn", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const pool = await playable();
    const random = [0.99, 0, 0.5, 0.25];
    expect(await drawInitials(db, 4, NOW, inTurn(random))).toEqual({ result: "drawn", initials: random.map((r) => landsOn(pool, r)) });
    expect(new Set(random.map((r) => landsOn(pool, r))).size).toBe(4);
  });

  it("draws again when a number comes up twice, so no initials are drawn twice", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const pool = await playable();
    const draw = await drawInitials(db, 3, NOW, inTurn([0.5, 0.5, 0.5, 0.1, 0.1, 0.9]));
    expect(draw).toEqual({ result: "drawn", initials: [landsOn(pool, 0.5), landsOn(pool, 0.1), landsOn(pool, 0.9)] });
  });

  it("can land on every playable initials, each on an equal share of the random numbers", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const pool = await playable();
    const drawn: string[] = [];
    for (let k = 0; k < pool.length; k++) {
      const draw = await drawInitials(db, 1, NOW, inTurn([(k + 0.5) / pool.length]));
      drawn.push(...(draw.result === "drawn" ? draw.initials : []));
    }
    expect(drawn).toEqual(pool.map((p) => p.initials));
  });

  it("draws at random when given no source: different games get different initials", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const games = new Set<string>();
    for (let game = 0; game < 20; game++) games.add(JSON.stringify(await drawInitials(db, 10, NOW)));
    expect(games.size).toBeGreaterThan(15);
  });

  it("is not ready while fewer initials are playable than asked for, as before the index is imported", async () => {
    expect(await drawInitials(db, 10, NOW)).toEqual({ result: "not-ready" });
    await setSettings(1_000_000, 30);
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const pool = await playable();
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.length).toBeLessThan(10);
    expect(await drawInitials(db, pool.length + 1, NOW)).toEqual({ result: "not-ready" });
    expect(await drawInitials(db, pool.length, NOW)).toMatchObject({ result: "drawn" });
  });

  it("never draws a Daily's initials from the earliest date in use on, so a game can't show a Daily's names early", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const pool = await playable();
    const [past, yesterday, today, ahead] = [pool[0]!.initials, pool[1]!.initials, pool[2]!.initials, pool[3]!.initials];
    const day = dayNumber(NOW);
    const dailies: [number, string][] = [[day - 2, past], [day - 1, yesterday], [day, today], [day + 2, ahead]];
    await db.batch(dailies.map(([daily, initials]) => db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, ?)").bind(dayDate(daily), initials)));
    const drawnAll = await drawInitials(db, pool.length - 3, NOW);
    expect(drawnAll).toMatchObject({ result: "drawn" });
    expect(drawnAll.result === "drawn" ? [...drawnAll.initials].sort() : []).toEqual([past, ...pool.slice(4).map((p) => p.initials)].sort());
    expect(await drawInitials(db, pool.length - 2, NOW)).toEqual({ result: "not-ready" });
    // Each initials left is drawn on an equal share of the random numbers.
    const left = [past, ...pool.slice(4).map((p) => p.initials)];
    const drawn: string[] = [];
    for (let k = 0; k < left.length; k++) {
      const draw = await drawInitials(db, 1, NOW, inTurn([(k + 0.5) / left.length]));
      drawn.push(...(draw.result === "drawn" ? draw.initials : []));
    }
    expect(drawn.sort()).toEqual(left.sort());
    await db.prepare("DELETE FROM dailies").run();
  });

  it("draws once more when a rebuild lands between its two reads", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const { db: rebuiltMeanwhile, reads } = shrinkingPoolAfterTheFirstRead(db, 5);
    const draw = await drawInitials(rebuiltMeanwhile, 3, NOW, inTurn([0.99, 0.5, 0]));
    const after = await playable();
    expect(after).toHaveLength(5);
    expect(draw).toEqual({ result: "drawn", initials: [landsOn(after, 0.99), landsOn(after, 0.5), landsOn(after, 0)] });
    expect(reads.n).toBe(4);
  });

  it("takes two D1 trips", async () => {
    await rebuildPlayableInitialsIfAsked(db, NOW);
    const { db: counted, trips } = countingDb(db);
    await drawInitials(counted, 10, NOW);
    expect(trips.n).toBe(2);
  });
});

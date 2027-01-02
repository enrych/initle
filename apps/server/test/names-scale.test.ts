// The names data at production size (#190, #272): a million made-up entities and their aliases in local D1
// (test/synthetic-entities.ts), beside the dev seed. Every game read (names/entity-queries.ts ENTITY_QUERIES) must
// seek an index, and a whole check must read only the rows it needs, however crowded the initials. Rows read, not
// time, is asserted: it is the same on any machine (part of `pnpm test`; alone: `npx vitest run test/names-scale.test.ts`).
import { DIFFICULTY_LEVELS, ENTRY_MAX_LENGTH, WEEKDAYS, dayDate } from "@initle/core";
import { describe, expect, it } from "vitest";
import { type Entry, checkEntry } from "../src/names/entry-check";
import { OTHER_ALIASES_MAX } from "../src/names/entity-details";
import { ENTITY_QUERIES } from "../src/names/entity-queries";
import { dailyGame } from "../src/names/entry-receipt";
import { FAMOUS_MISSED_MAX, MISSED_KNOWN, MISSED_MOST_PLAYED_MAX, MISSED_SAMPLED, famousMissed } from "../src/names/famous-missed";
import { MAX_DRAWN_LETTERS, drawInitials, findOrDrawDaily } from "../src/names/initials-draw";
import { STUCK_HINT_BEST_ANSWERS, STUCK_HINT_CLASSES } from "../src/names/stuck-hint";
import { forgetGameSettings, loadGameSettings } from "../src/names/game-settings";
import { type BackgroundWork, forgetTypoCandidates, warmTypoCandidates } from "../src/names/typo-candidates";
import { addEntity, countingDb, db, explain, loadNamesSeed, orm, setSetting, sqlOf } from "./helpers";
import { seedSyntheticEntities, seededRandom } from "./synthetic-entities";

const ENTITIES = 1_000_000;
const ALIASES_AT_LEAST = 1_500_000;
/** An index seek reads about an index entry and a row per row it yields, at most this many; a scan reads millions. */
const READS_PER_ROW = 3;
/** Made-up entities sharing one label, more than any real one has ("John Smith" has under 200 articles). */
const NAMESAKES = 250;
/** The namesakes' initials, few of whose aliases are anyone else's. */
const NAMESAKE_INITIALS = "ZQ";
/** Entities a ten-player room may have named between them. */
const FOUND = 400;
const WELL_KNOWN = 500_000;
/** The settings the scale data is drawn with: its made-up views are spread thinner than real ones. */
const SETTINGS = { well_known_min_views: 20_000 };
const DRAW_SEED = 7;
/** A room's default levels (easy and medium), and a hard day's (medium and hard), as the migration sets them. */
const GAME_BAR = { ranges: [{ min: 150, max: null }, { min: 50, max: 149 }] };
const HARD_DAILY_BAR = { ranges: [{ min: 50, max: 149 }, { min: 15, max: 49 }] };
const placeAt = (initials: string) => ({ game: dailyGame(20_000, 1), initials });

/** What checks left running after they answered, as a request's ExecutionContext holds it. */
const leftRunning: Promise<unknown>[] = [];
const background: BackgroundWork = { waitUntil: (promise) => void leftRunning.push(promise) };
const settled = async () => void (await Promise.all(leftRunning.splice(0)));
const check = (on: D1Database, entry: Entry) => checkEntry(on, entry, background);

const first = async <T>(sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<T>())!;

/** What one call costs D1: its trips, statements and rows read. */
async function costOf(call: (on: D1Database) => Promise<unknown>) {
  const { db: counted, trips } = countingDb(db);
  await call(counted);
  return { ...trips };
}

/** Average ms per call of `run` over `times` calls: printed only, as a shared runner's timing varies run to run. */
async function averageMs(times: number, run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  for (let k = 0; k < times; k++) await run();
  return (performance.now() - start) / times;
}

describe(`the names data at ${ENTITIES.toLocaleString("en")} entities`, () => {
  it("seeds, then every game read seeks an index (EXPLAIN QUERY PLAN) and reads only the rows it needs", { timeout: 900_000 }, async () => {
    await loadNamesSeed();
    const seedStart = performance.now();
    const aliases = await seedSyntheticEntities(db, ENTITIES);
    const seedMs = performance.now() - seedStart;
    expect(aliases).toBeGreaterThanOrEqual(ALIASES_AT_LEAST);
    await setSetting("well_known_min_views", SETTINGS.well_known_min_views);
    await setSetting("typo_suggestions_enabled", true);

    // The most crowded initials, and the best-known entities under them: what a room may have named.
    const crowded = await first<{ initials: string; id: number; aliases: number }>(
      "SELECT i.initials, i.id, COUNT(*) AS aliases FROM entity_aliases a JOIN initials i ON i.id = a.initials_id GROUP BY a.initials_id ORDER BY aliases DESC LIMIT 1",
    );
    const found = (
      await db.prepare("SELECT DISTINCT a.entity_id FROM entity_aliases a JOIN entities e ON e.id = a.entity_id WHERE a.initials_id = ? ORDER BY e.wikipedia_views DESC LIMIT ?").bind(crowded.id, FOUND).all<{ entity_id: number }>()
    ).results.map((r) => r.entity_id);
    // A well-known entity with many namesakes, most of them obscure.
    for (let k = 0; k < NAMESAKES; k++) await addEntity("Zebedee Quillfeather", k === 0 ? WELL_KNOWN : 1000 + k);
    const taylorSwift = await first<{ id: number }>("SELECT id FROM entities WHERE label = 'Taylor Swift'");

    const plans: Record<string, string> = {};
    const queries = {
      entityNamed: ENTITY_QUERIES.entityNamed(orm, "TS", "taylorswift", 0),
      typoCandidates: ENTITY_QUERIES.typoCandidates(orm, crowded.initials),
      missedEntities: ENTITY_QUERIES.missedEntities(orm, crowded.initials, found, { mostPlayed: MISSED_MOST_PLAYED_MAX, bestKnown: MISSED_KNOWN, sampled: MISSED_SAMPLED, sampleSeed: 1 }),
      bestAnswerClasses: ENTITY_QUERIES.bestAnswerClasses(orm, crowded.initials, { bestAnswers: STUCK_HINT_BEST_ANSWERS, classes: STUCK_HINT_CLASSES }),
      playableNeverDaily: ENTITY_QUERIES.playableNeverDaily(orm, HARD_DAILY_BAR, MAX_DRAWN_LETTERS),
      playableNotDailyFrom: ENTITY_QUERIES.playableNotDailyFrom(orm, GAME_BAR, MAX_DRAWN_LETTERS, "2027-01-01"),
      playable: ENTITY_QUERIES.playable(orm, GAME_BAR, MAX_DRAWN_LETTERS),
      dailyInitialsOf: ENTITY_QUERIES.dailyInitialsOf(orm, "2027-01-01"),
      addDaily: ENTITY_QUERIES.addDaily(orm, 1, "2027-01-01"),
      addFind: ENTITY_QUERIES.addFind(orm, 1),
      addFindIfRecorded: ENTITY_QUERIES.addFindIfRecorded(orm, 1),
      entityAbout: ENTITY_QUERIES.entityAbout(orm, taylorSwift.id),
      otherAliasesOf: ENTITY_QUERIES.otherAliasesOf(orm, taylorSwift.id, OTHER_ALIASES_MAX),
    } satisfies Record<keyof typeof ENTITY_QUERIES, unknown>;
    for (const [name, query] of Object.entries(queries)) {
      const plan = await explain(sqlOf(query));
      plans[name] = plan.join("; ");
      for (const step of plan) expect(`${name}: ${step}`).not.toMatch(/SCAN (entities|entity_aliases|initials)\b/);
    }
    expect(plans.entityNamed).toMatch(/SEARCH entity_aliases USING INDEX entity_aliases_live_match \(initials_id=\? AND match_key=\?\)/);
    // Typo candidates are the initials' aliases off their index, each one's entity by its id.
    expect(plans.typoCandidates).toMatch(/SEARCH entity_aliases USING INDEX entity_aliases_live_match \(initials_id=\?\)/);
    expect(plans.typoCandidates).toMatch(/SEARCH e USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    // The missed read takes the initials' aliases off their index once, and each one's entity by its id.
    expect(plans.missedEntities).toMatch(/SEARCH entity_aliases USING INDEX entity_aliases_live_match \(initials_id=\?\)/);
    expect(plans.missedEntities).toMatch(/SEARCH entities USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    // A stuck hint's classes, as the missed read: the initials' aliases off their index once, each one's entity by its id.
    expect(plans.bestAnswerClasses).toMatch(/SEARCH entity_aliases USING INDEX entity_aliases_live_match \(initials_id=\?\)/);
    expect(plans.bestAnswerClasses).toMatch(/SEARCH e USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    // A draw reads the initials in each range of its levels off their stored counts, a Daily's with a maximum as a
    // game's without, and no alias or entity.
    expect(plans.playableNeverDaily).toMatch(/MULTI-INDEX OR; INDEX 1; SEARCH initials USING COVERING INDEX initials_well_known_count \(well_known_count>\? AND well_known_count<\?\); INDEX 2; SEARCH initials USING COVERING INDEX initials_well_known_count \(well_known_count>\? AND well_known_count<\?\)/);
    expect(plans.playable).toMatch(/INDEX 1; SEARCH initials USING COVERING INDEX initials_well_known_count \(well_known_count>\?\); INDEX 2; SEARCH initials USING COVERING INDEX initials_well_known_count \(well_known_count>\? AND well_known_count<\?\)/);
    for (const name of ["playableNeverDaily", "playableNotDailyFrom", "playable"]) expect(plans[name], name).not.toMatch(/entity_aliases|entities/);
    expect(plans.playableNeverDaily).toMatch(/SEARCH dailies USING COVERING INDEX dailies_initials_id \(initials_id=\?\)/);
    expect(plans.playableNotDailyFrom).toMatch(/SEARCH dailies USING COVERING INDEX dailies_initials_id \(initials_id=\? AND daily_date>\?\)/);
    expect(plans.dailyInitialsOf).toMatch(/SEARCH dailies USING PRIMARY KEY \(daily_date=\?\)/);
    for (const name of ["addFind", "addFindIfRecorded"]) expect(plans[name], name).toMatch(/SEARCH entity_aliases USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    expect(plans.otherAliasesOf).toMatch(/SEARCH entity_aliases USING INDEX entity_aliases_entity_spelling \(entity_id=\?\)/);

    // Whole checks, as a game makes them. Each is checked for what it answers, then for what it cost.
    const entries = {
      accepted: { initials: "TS", text: "Taylor Swift" },
      acceptedAmongNamesakes: { initials: NAMESAKE_INITIALS, text: "Zebedee Quillfeather" },
      corrected: { initials: "TS", text: "Tailor Swift" },
      correctedAmongNamesakes: { initials: NAMESAKE_INITIALS, text: "Zebedee Quilfeather" },
      notCountedNothingNear: { initials: crowded.initials, text: "Qqxqqxqqxqqx" },
      notCountedCrowded: { initials: crowded.initials, text: "Shabraneth" },
      notCountedLongestSearched: { initials: crowded.initials, text: "x".repeat(40) },
      notCountedLongestEntry: { initials: crowded.initials, text: "x".repeat(ENTRY_MAX_LENGTH) },
    } satisfies Record<string, Entry>;
    const results: Record<string, string> = {};
    const cost: Record<string, Awaited<ReturnType<typeof costOf>>> = {};
    // A miss's first check under its initials in a new isolate loads the settings and their well-known spellings,
    // waiting for them a short while at most (cold, its cost counted once the load is done); the next reads neither (warm).
    for (const [name, entry] of Object.entries(entries)) {
      forgetTypoCandidates();
      forgetGameSettings();
      cost[`${name}Cold`] = await costOf(async (on) => (await check(on, entry), await settled()));
      results[name] = (await check(db, entry)).result;
      cost[name] = await costOf((on) => check(on, entry));
    }
    const crowdedCandidates = await ENTITY_QUERIES.typoCandidates(orm, crowded.initials);
    const { notCountedCrowded, ...others } = results;
    // In initials this crowded, a made-up entry may well be a slip of some alias.
    expect(notCountedCrowded).not.toBe("accepted");
    expect(others).toEqual({
      accepted: "accepted",
      acceptedAmongNamesakes: "accepted",
      corrected: "corrected",
      correctedAmongNamesakes: "corrected",
      notCountedNothingNear: "not_counted",
      notCountedLongestSearched: "not_counted",
      notCountedLongestEntry: "not_counted",
    });
    expect(await famousMissed(db, placeAt(crowded.initials), found)).toHaveLength(FAMOUS_MISSED_MAX);
    cost.famousMissed = await costOf((on) => famousMissed(on, placeAt(crowded.initials), found));
    cost.famousMissedNoneFound = await costOf((on) => famousMissed(on, placeAt(crowded.initials), []));
    cost.famousMissedSmall = await costOf((on) => famousMissed(on, placeAt(NAMESAKE_INITIALS), []));
    const drawnAt = Date.parse("2027-01-01T12:00:00Z");
    // Seeded draws, so a run can be repeated.
    expect(await drawInitials(db, 10, DIFFICULTY_LEVELS, drawnAt, seededRandom(DRAW_SEED))).toMatchObject({ result: "drawn" });
    forgetGameSettings();
    cost.drawOfTen = await costOf((on) => drawInitials(on, 10, DIFFICULTY_LEVELS, drawnAt, seededRandom(DRAW_SEED)));
    for (const level of DIFFICULTY_LEVELS) {
      expect(await drawInitials(db, 1, [level], drawnAt, seededRandom(DRAW_SEED)), level).toMatchObject({ result: "drawn" });
      cost[`drawOf${level}`] = await costOf((on) => drawInitials(on, 1, [level], drawnAt, seededRandom(DRAW_SEED)));
    }
    expect(await findOrDrawDaily(db, dayDate(20_000), seededRandom(DRAW_SEED))).toEqual(expect.any(String));
    cost.dailyDraw = await costOf((on) => findOrDrawDaily(on, dayDate(20_001), seededRandom(DRAW_SEED)));
    await setSetting("daily_hard_weekdays", WEEKDAYS);
    expect(await findOrDrawDaily(db, dayDate(20_002), seededRandom(DRAW_SEED))).toEqual(expect.any(String));
    cost.hardDailyDraw = await costOf((on) => findOrDrawDaily(on, dayDate(20_003), seededRandom(DRAW_SEED)));
    const impossibleMin = (await loadGameSettings(orm)).level_impossible_min_well_known;
    const playable = await first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM (SELECT a.initials_id FROM entities e JOIN live_entity_aliases a ON a.entity_id = e.id WHERE e.wikipedia_views >= ?
       GROUP BY a.initials_id HAVING COUNT(DISTINCT a.entity_id) >= ?)`,
      SETTINGS.well_known_min_views,
      impossibleMin,
    );
    const stored = await first<{ playable: number; drawable: number }>(
      "SELECT COUNT(*) AS playable, SUM(length(initials) <= ?) AS drawable FROM initials WHERE well_known_count >= ?",
      MAX_DRAWN_LETTERS,
      impossibleMin,
    );
    const initials = await first<{ n: number }>("SELECT COUNT(*) AS n FROM initials");
    const smallAliases = await first<{ n: number }>("SELECT COUNT(*) AS n FROM entity_aliases a JOIN initials i ON i.id = a.initials_id WHERE i.initials = ?", NAMESAKE_INITIALS);
    // For comparison only: what one scan of the aliases costs.
    const fullScan = (await db.prepare("SELECT COUNT(*) FROM entity_aliases WHERE alias LIKE '%zz%'").all()).meta.rows_read;

    // Cold: the answer a miss waits for (the load, up to its bound), and a round start's load alone.
    const coldAnswerMs = (entry: Entry) => averageMs(5, async () => (forgetTypoCandidates(), await check(db, entry), await settled()));
    const loadMs = (initials: string) => averageMs(5, async () => (forgetTypoCandidates(), warmTypoCandidates(db, initials, background), await settled()));
    await settled();
    const ms = {
      accepted: await averageMs(200, () => check(db, entries.accepted)),
      correctedColdAnswer: await coldAnswerMs(entries.corrected),
      corrected: await averageMs(200, () => check(db, entries.corrected)),
      notCounted: await averageMs(200, () => check(db, entries.notCountedNothingNear)),
      notCountedCrowdedColdAnswer: await coldAnswerMs(entries.notCountedCrowded),
      crowdedLoad: await loadMs(crowded.initials),
      notCountedCrowded: await averageMs(200, () => check(db, entries.notCountedCrowded)),
      famousMissed: await averageMs(100, () => famousMissed(db, placeAt(crowded.initials), found)),
      famousMissedSmall: await averageMs(100, () => famousMissed(db, placeAt(NAMESAKE_INITIALS), [])),
      drawOfTen: await averageMs(20, () => drawInitials(db, 10, DIFFICULTY_LEVELS, drawnAt)),
    };

    // Printed for the PR: the plans, what each read cost and the timings (local D1, so mostly the per-query overhead).
    const crowdedSpellings = { count: crowdedCandidates.length, chars: crowdedCandidates.reduce((sum, c) => sum + c.matchKey.length + c.label.length, 0) };
    console.info(JSON.stringify({ entities: ENTITIES, aliases, initials: initials.n, playable: playable.n, drawable: stored.drawable, seedMs: Math.round(seedMs), crowded, crowdedSpellings, plans, cost, fullScan, avgMs: ms }, null, 2));

    // Three rows per alias: its entity twice (once by the live filter, once for its label and views), and its class.
    const READS_PER_ALIAS = 3 * READS_PER_ROW;
    expect(cost.accepted).toMatchObject({ n: 1 });
    expect(cost.accepted!.rowsRead).toBeLessThanOrEqual(READS_PER_ALIAS);
    // Every entity that has the alias is read, to credit the best known.
    expect(cost.acceptedAmongNamesakes!.rowsRead).toBeLessThanOrEqual(READS_PER_ALIAS * (NAMESAKES + 1));
    // An entry that can't be a name, or whose pieces no alias has, costs the exact check alone.
    expect(cost.notCountedLongestEntry!.rowsRead).toBeLessThanOrEqual(READS_PER_ROW);
    // A miss that could be a typo reads the initials' aliases on its first check, and their entities: never more.
    const MISSES = ["corrected", "correctedAmongNamesakes", "notCountedNothingNear", "notCountedCrowded", "notCountedLongestSearched"];
    for (const name of MISSES) expect(cost[`${name}Cold`], name).toMatchObject({ n: 3 });
    expect(cost.notCountedCrowdedCold!.rowsRead).toBeLessThanOrEqual(READS_PER_ALIAS * crowded.aliases);
    // Then only the exact check: the settings are held, and the typo is ranked in memory.
    for (const name of MISSES) expect(cost[name], name).toMatchObject({ n: 1 });
    for (const name of MISSES) expect(cost[name]!.rowsRead, name).toBeLessThanOrEqual(READS_PER_ROW);
    // The missed read reads every alias under the initials with its entity, whatever was found, sums each entity's
    // play counts, and ranks each missed entity three times (by views, by play count, and in the game's draw): never
    // the whole table.
    const READS_PER_MISSED_ALIAS = READS_PER_ALIAS + 4;
    for (const name of ["famousMissed", "famousMissedNoneFound"]) expect(cost[name]!.rowsRead, name).toBeLessThanOrEqual(READS_PER_MISSED_ALIAS * crowded.aliases);
    expect(cost.famousMissedSmall!.rowsRead).toBeLessThanOrEqual(READS_PER_MISSED_ALIAS * smallAliases.n);
    // The stored counts are the live ones.
    expect(stored.playable).toBe(playable.n);
    // In a new isolate: one trip for the settings, and one for the draw.
    expect(cost.drawOfTen).toMatchObject({ n: 2 });
    // A draw reads the initials at its levels off their counts, whatever the letters, and each one's Dailies, never an
    // alias: at every level (the most) a few rows per initials playable at some level, 1,634 here and about 4,600 in
    // production (January 2027), however many aliases there are. As a Daily's draw.
    for (const name of ["drawOfTen", ...DIFFICULTY_LEVELS.map((level) => `drawOf${level}`), "dailyDraw", "hardDailyDraw"]) {
      expect(cost[name]!.rowsRead, name).toBeLessThanOrEqual(READS_PER_ROW * stored.playable);
    }
  });
});

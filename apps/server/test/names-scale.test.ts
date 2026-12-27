// The names index at production size (#190): 2.5 million made-up names and over 5 million spellings in local D1
// (test/synthetic-names.ts), beside the dev seed, with the owner's rulings in place. Every read of the index
// (names/index-queries.ts NAMES_INDEX) must seek an index, and a whole check must read only the rows it needs, however
// crowded the initials. Rows read, not time, is asserted: it is the same on any machine (part of `pnpm test`; alone:
// `npx vitest run test/names-scale.test.ts`).
import { ENTRY_MAX_LENGTH, matchKey } from "@initle/core";
import { describe, expect, it } from "vitest";
import { DAILIES } from "../src/daily/dailies-repo";
import { pickDailiesAhead, pickDaily } from "../src/daily/schedule";
import { type Entry, SOUND_ALIKES_MAX, checkEntry } from "../src/names/entry-check";
import { FAMOUS_MISSED_MAX, famousMissed } from "../src/names/famous-missed";
import { NAMES_INDEX } from "../src/names/index-queries";
import { OTHER_NAMES_MAX } from "../src/names/name-details";
import { drawInitials } from "../src/names/initials-draw";
import { rebuildPlayableInitialsIfAsked } from "../src/names/playable-initials";
import { PLAYABLE } from "../src/names/playable-initials-repo";
import { addName, countingDb, db, explain, loadNamesSeed, orm, rowsRead, sqlOf } from "./helpers";
import { seedSyntheticNames } from "./synthetic-names";

const NAMES = 2_500_000;
const SPELLINGS_AT_LEAST = 5_000_000;
/** An index seek reads about an index entry and a row per row it yields, at most this many; a scan reads millions. */
const READS_PER_ROW = 3;
/** Made-up names sharing one spelling, more than any real one has ("John Smith" has under 200 articles). */
const NAMESAKES = 250;
/** Names a ten-player room may have found between them. */
const FOUND = 400;
/** Spellings the owner has ruled on, most of them denied. */
const RULINGS = 500;
const FIRST_MADE_UP_WIKIDATA_ID = 2_000_000_000;
const WELL_KNOWN = 500_000;
/** What makes initials playable, as the migrations start it. */
const BAR = { well_known_fame: 100_000, min_well_known: 15 };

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

describe(`the names index at ${NAMES.toLocaleString("en")} names`, () => {
  it("seeds, then every read of it seeks an index (EXPLAIN QUERY PLAN) and a check reads only the rows it needs", { timeout: 900_000 }, async () => {
    await loadNamesSeed();
    const seedStart = performance.now();
    await seedSyntheticNames(db, NAMES);
    const seedMs = performance.now() - seedStart;
    const { spellings } = await first<{ spellings: number }>("SELECT COUNT(*) AS spellings FROM name_spellings");
    expect(spellings).toBeGreaterThanOrEqual(SPELLINGS_AT_LEAST);

    // The most crowded places of the index: the initials with the most spellings, and under them the sound that most
    // well-known spellings share, which is more than the search will tell apart.
    const crowded = await first<{ initials: string; spellings: number }>("SELECT initials, COUNT(*) AS spellings FROM name_spellings GROUP BY initials ORDER BY spellings DESC LIMIT 1");
    const loudest = await first<{ sound_key: string; spellings: number; match_key: string }>(
      `SELECT sound_key, COUNT(DISTINCT match_key) AS spellings, MIN(match_key) AS match_key FROM name_spellings
       WHERE initials = ? AND sound_key <> '' AND fame >= (SELECT well_known_fame FROM name_settings) GROUP BY sound_key ORDER BY spellings DESC LIMIT 1`,
      crowded.initials,
    );
    for (let k = loudest.spellings; k <= SOUND_ALIKES_MAX; k++) await addName(FIRST_MADE_UP_WIKIDATA_ID + NAMESAKES + k, `${loudest.match_key}${"h".repeat(k + 1)}`, WELL_KNOWN);
    const found = (await db.prepare("SELECT DISTINCT name_id FROM name_spellings WHERE initials = ? ORDER BY fame DESC LIMIT ?").bind(crowded.initials, FOUND).all<{ name_id: number }>()).results.map((r) => r.name_id);

    // The owner's rulings, as a year of reviews leaves them: spellings under the crowded initials denied, one allowed.
    await db
      .prepare("INSERT INTO name_rulings (initials, match_key, ruling) SELECT DISTINCT initials, match_key, 'deny' FROM name_spellings WHERE initials = ?1 AND fame < 1000 LIMIT ?2")
      .bind(crowded.initials, RULINGS)
      .run();
    const taylorSwift = await first<{ id: number }>("SELECT id FROM names WHERE name = 'Taylor Swift'");
    await db.prepare("INSERT INTO name_rulings (initials, match_key, ruling, name_id) VALUES ('TS', 'tswift', 'allow', ?)").bind(taylorSwift.id).run();
    const denied = await first<{ match_key: string }>("SELECT match_key FROM name_rulings WHERE initials = ? AND ruling = 'deny' LIMIT 1", crowded.initials);

    // A well-known name with many namesakes, most of them obscure.
    for (let k = 0; k < NAMESAKES; k++) await addName(FIRST_MADE_UP_WIKIDATA_ID + k, "Zebedee Quillfeather", k === 0 ? WELL_KNOWN : 1000 + k);

    // A game on the last day of those years: the Dailies of its earliest date in use on are left out of its draw.
    const DRAWN_AT = Date.parse("2036-12-29T12:00:00Z");

    const plans: Record<string, string> = {};
    const queries = {
      allowedName: NAMES_INDEX.allowedName(orm, "TS", "tswift"),
      mostFamousSpelt: NAMES_INDEX.mostFamousSpelt(orm, "TS", "taylorswift"),
      spellingsAmong: NAMES_INDEX.spellingsAmong(orm, "TS", ["tailorswift", "taylorswift"]),
      spellingsSounding: NAMES_INDEX.spellingsSounding(orm, crowded.initials, loudest.sound_key, SOUND_ALIKES_MAX),
      mostFamousWellKnown: NAMES_INDEX.mostFamousWellKnown(orm, crowded.initials, found, FAMOUS_MISSED_MAX),
      namesFound: NAMES_INDEX.namesFound(orm, "TS", [
        { nameId: taylorSwift.id, matchKey: "taylorswift", text: "Taylor Swift" },
        { nameId: taylorSwift.id, matchKey: "tswift", text: "T Swift" },
      ]),
      nameAbout: NAMES_INDEX.nameAbout(orm, taylorSwift.id),
      otherNamesOf: NAMES_INDEX.otherNamesOf(orm, taylorSwift.id, OTHER_NAMES_MAX),
      playableInitials: NAMES_INDEX.playableInitials(orm, { from: "P", before: "Q" }, BAR),
    } satisfies Record<keyof typeof NAMES_INDEX, unknown>;
    for (const [name, query] of Object.entries(queries)) {
      const plan = await explain(sqlOf(query));
      plans[name] = plan.join("; ");
      for (const step of plan) expect(`${name}: ${step}`).not.toMatch(/SCAN (names|name_spellings|name_rulings)\b/);
    }
    expect(plans.mostFamousSpelt).toMatch(/SEARCH name_spellings USING (COVERING )?INDEX name_spellings_spelling \(initials=\? AND match_key=\?\)/);
    expect(plans.spellingsAmong).toMatch(/SEARCH name_spellings EXISTS USING INDEX name_spellings_spelling \(initials=\? AND match_key=\?\)/);
    // Sound-alikes stop at the fame bar and are read from the index alone.
    expect(plans.spellingsSounding).toMatch(/SEARCH name_spellings USING COVERING INDEX name_spellings_sound \(initials=\? AND sound_key=\? AND fame>\?\)/);
    // The best-known names come off the index in order: no sort, so the limit stops the read.
    expect(plans.mostFamousWellKnown).toMatch(/SEARCH name_spellings USING INDEX name_spellings_fame \(initials=\? AND fame>\?\)/);
    // Only the names listed, at most the limit, are sorted once they are read.
    expect(plans.mostFamousWellKnown!.split("SCAN top")[0]).not.toMatch(/TEMP B-TREE/);
    // A name's spellings are matched against found names' and namesakes' by seeking each spelling, never by walking the initials.
    expect(plans.mostFamousWellKnown).toMatch(/SEARCH own_spelling USING INDEX name_spellings_name_id \(name_id=\?\); SEARCH other_spelling USING COVERING INDEX name_spellings_spelling \(initials=\? AND match_key=\?\)/);
    expect(plans.mostFamousWellKnown).not.toMatch(/SEARCH other_spelling USING [A-Z ]*INDEX \w+ \(initials=\?\)/);
    // Each name listed is spelt by seeking its own spellings under the initials.
    expect(plans.mostFamousWellKnown).toMatch(/SEARCH shown_spelling USING INDEX name_spellings_fame \(initials=\? AND fame=\? AND name_id=\?\)/);
    // Each name found is spelt by seeking the one spelling it was found by.
    expect(plans.namesFound).toMatch(/SEARCH names USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    expect(plans.namesFound).toMatch(/SEARCH name_spellings USING INDEX name_spellings_spelling \(initials=\? AND match_key=\? AND name_id=\?\)/);
    // A name's details read its row and its own spellings.
    expect(plans.nameAbout).toMatch(/SEARCH names USING INTEGER PRIMARY KEY \(rowid=\?\)/);
    expect(plans.otherNamesOf).toMatch(/SEARCH name_spellings USING INDEX name_spellings_name_id \(name_id=\?\)/);

    // Whole checks, as a game makes them. Each is checked for what it answers, then for what it cost.
    const entries = {
      accepted: { initials: "TS", text: "Taylor Swift" },
      acceptedByRuling: { initials: "TS", text: "T Swift" },
      acceptedAmongNamesakes: { initials: "ZQ", text: "Zebedee Quillfeather" },
      corrected: { initials: "TS", text: "Tailor Swift" },
      correctedAmongNamesakes: { initials: "ZQ", text: "Zebedee Quilfeather" },
      deniedSpelling: { initials: crowded.initials, text: denied.match_key },
      notCountedNothingNear: { initials: crowded.initials, text: "Qqxqqxqqxqqx" },
      notCountedUnderTheCommonestSound: { initials: crowded.initials, text: `${loudest.match_key}aeiou` },
      notCountedLongestSearched: { initials: crowded.initials, text: "x".repeat(40) },
      notCountedLongestEntry: { initials: crowded.initials, text: "x".repeat(ENTRY_MAX_LENGTH) },
    } satisfies Record<string, Entry>;
    const results: Record<string, string> = {};
    const cost: Record<string, Awaited<ReturnType<typeof costOf>>> = {};
    for (const [name, entry] of Object.entries(entries)) {
      results[name] = (await checkEntry(db, entry, 0)).result;
      cost[name] = await costOf((on) => checkEntry(on, entry, 0));
    }
    // A denied spelling is never accepted; in an index this crowded another name may be a slip away.
    const { deniedSpelling, ...others } = results;
    expect(deniedSpelling).not.toBe("accepted");
    expect(others).toEqual({
      accepted: "accepted",
      acceptedByRuling: "accepted",
      acceptedAmongNamesakes: "accepted",
      corrected: "corrected",
      correctedAmongNamesakes: "corrected",
      notCountedNothingNear: "not_counted",
      notCountedUnderTheCommonestSound: "not_counted",
      notCountedLongestSearched: "not_counted",
      notCountedLongestEntry: "not_counted",
    });
    expect(await famousMissed(db, crowded.initials, found)).toHaveLength(FAMOUS_MISSED_MAX);
    cost.famousMissed = await costOf((on) => famousMissed(on, crowded.initials, found));
    // For comparison only: what one scan of the spellings costs.
    const fullScan = (await db.prepare("SELECT COUNT(*) FROM name_spellings WHERE sound_key LIKE '%zz%'").all()).meta.rows_read;

    const ms = {
      accepted: await averageMs(200, () => checkEntry(db, entries.accepted, 0)),
      corrected: await averageMs(200, () => checkEntry(db, entries.corrected, 0)),
      notCounted: await averageMs(200, () => checkEntry(db, entries.notCountedNothingNear, 0)),
      notCountedLongestSearched: await averageMs(50, () => checkEntry(db, entries.notCountedLongestSearched, 0)),
      famousMissed: await averageMs(200, () => famousMissed(db, crowded.initials, found)),
    };

    // Printed for the PR: the plans, what each check cost and the timings (local D1, so mostly the per-query overhead).
    console.info(JSON.stringify({ names: NAMES, spellings, seedMs: Math.round(seedMs), crowded, loudest, plans, cost, fullScan, avgMs: ms }, null, 2));

    /** The queue's write: the ruling it looks for and the row it counts on. */
    const QUEUED = READS_PER_ROW * 2;
    /** A misspelling's slips and sound-alikes that turn out to be spellings: a handful, each read once. */
    const NEAR = READS_PER_ROW * 5;
    const rowsReadAtMost = {
      accepted: READS_PER_ROW * 2,
      acceptedByRuling: READS_PER_ROW * 2,
      // Every name that shares the spelling is read, to credit the most famous.
      acceptedAmongNamesakes: READS_PER_ROW * (NAMESAKES + 1),
      corrected: NEAR + READS_PER_ROW * 2 + QUEUED,
      // The slip is found among the namesakes, then the most famous of them is read.
      correctedAmongNamesakes: READS_PER_ROW * (NAMESAKES + 1) * 2 + QUEUED,
      deniedSpelling: NEAR + READS_PER_ROW * 2 + QUEUED,
      notCountedNothingNear: NEAR + QUEUED,
      // One spelling past the most it tells apart, however many share the sound.
      notCountedUnderTheCommonestSound: READS_PER_ROW * (SOUND_ALIKES_MAX + 2) + NEAR + QUEUED,
      // A slip that isn't a spelling reads nothing, so thousands of slips cost what a few do.
      notCountedLongestSearched: NEAR + QUEUED,
      notCountedLongestEntry: QUEUED,
      // The found names are read twice from the list given (to skip them in the index, then to match spellings
      // against) and skipped once in the index; each name listed has its spellings matched against theirs and its namesakes'.
      famousMissed: 2 * FOUND + READS_PER_ROW * (FAMOUS_MISSED_MAX * 3 + FOUND),
    };
    for (const [name, rows] of Object.entries(rowsReadAtMost)) expect(cost[name]!.rowsRead, name).toBeLessThanOrEqual(rows);
    expect(cost.accepted).toMatchObject({ n: 1, statements: 2 });
    expect(cost.notCountedLongestEntry).toMatchObject({ n: 2, statements: 3 });
    // 40 letters: 2,185 slips in statements of 98, the sound-alikes, the exact check's two and the queue's one.
    expect(cost.notCountedLongestSearched!.statements).toBeLessThanOrEqual(2 + 23 + 1 + 1);
  });
  it("derives the playable initials a first letter at a time, then draws and picks Dailies without reading the index", { timeout: 300_000 }, async () => {
    const { spellings } = await first<{ spellings: number }>("SELECT COUNT(*) AS spellings FROM name_spellings");
    const letterReads: number[] = [];
    let slowestLetterMs = 0;
    for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      const start = performance.now();
      letterReads.push(await rowsRead(NAMES_INDEX.playableInitials(orm, { from: letter, before: String.fromCharCode(letter.charCodeAt(0) + 1) }, BAR)));
      slowestLetterMs = Math.max(slowestLetterMs, performance.now() - start);
    }
    const allLettersRead = letterReads.reduce((sum, read) => sum + read, 0);
    // Each spelling's index entry is read once, by one letter, and no table row.
    expect(allLettersRead).toBeLessThanOrEqual(spellings + 26);
    expect(Math.max(...letterReads)).toBeLessThan(spellings / 5);
    const countPlan = (await explain(sqlOf(NAMES_INDEX.playableInitials(orm, { from: "P", before: "Q" }, BAR)))).join("; ");
    expect(countPlan).toMatch(/SEARCH name_spellings USING COVERING INDEX name_spellings_fame \(initials>\? AND initials<\?\)/);

    const rebuildStart = performance.now();
    const playable = (await rebuildPlayableInitialsIfAsked(db, Date.now()))!;
    const rebuildMs = performance.now() - rebuildStart;
    expect(playable).toBeGreaterThan(100);

    // Ten years of Dailies already picked, round the playable initials in turn.
    const YEARS_PLAYED_DAYS = 3_650;
    await db
      .prepare(
        `WITH RECURSIVE day(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM day WHERE k < ?1)
         INSERT INTO dailies (daily_date, initials) SELECT date('2027-01-01', '+' || k || ' days'), (SELECT initials FROM playable_initials WHERE draw_number = 1 + k % ?2) FROM day`,
      )
      .bind(YEARS_PLAYED_DAYS, playable)
      .run();

    // A game on the last day of those years: the Dailies of its earliest date in use on are left out of its draw.
    const DRAWN_AT = Date.parse("2036-12-29T12:00:00Z");

    const plans: Record<string, string> = {};
    const queries = {
      settings: PLAYABLE.settings(orm),
      count: PLAYABLE.count(orm),
      drawNumbersOfDailiesFrom: PLAYABLE.drawNumbersOfDailiesFrom(orm, "2036-12-28"),
      byDrawNumbersNotDailiesFrom: PLAYABLE.byDrawNumbersNotDailiesFrom(orm, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "2036-12-28"),
      byDate: DAILIES.byDate(orm, "2037-06-01"),
      datesWithout: DAILIES.datesWithout(orm, ["2037-06-01", "2037-06-02", "2037-06-03", "2037-06-04"]),
      pickLongestUnused: DAILIES.pickLongestUnused(orm, "2037-06-02", "2036-06-02", 0.5),
    } satisfies Record<keyof typeof PLAYABLE | keyof typeof DAILIES, unknown>;
    for (const [name, query] of Object.entries(queries)) plans[name] = (await explain(sqlOf(query))).join("; ");
    // The playable initials are read whole by the pick alone; nothing scans the Dailies.
    for (const [name, plan] of Object.entries(plans)) expect(`${name}: ${plan}`).not.toMatch(/SCAN dailies\b/);
    for (const name of ["count", "drawNumbersOfDailiesFrom", "byDrawNumbersNotDailiesFrom"]) expect(`${name}: ${plans[name]}`).not.toMatch(/SCAN playable_initials\b/);
    expect(plans.pickLongestUnused).toMatch(/SEARCH dailies USING COVERING INDEX dailies_initials \(initials=\? AND daily_date>\?\)/);

    const cost = {
      // An hour of the job when nothing is asked for and every date ahead is picked.
      hourlyJobIdle: await costOf(async (on) => {
        await rebuildPlayableInitialsIfAsked(on, Date.now());
        await pickDailiesAhead(on, Date.parse("2030-01-01T12:00:00Z"));
      }),
      drawOfTen: await costOf((on) => drawInitials(on, 10, DRAWN_AT)),
      pickDaily: await costOf((on) => pickDaily(on, "2037-06-01")),
    };
    expect(await drawInitials(db, 10, DRAWN_AT)).toMatchObject({ result: "drawn" });
    expect(await pickDaily(db, "2037-06-01")).toMatchObject({ result: "picked" });
    const drawMs = await averageMs(200, () => drawInitials(db, 10, DRAWN_AT));

    console.info(JSON.stringify({ spellings, playable, playableInitialsRowsRead: allLettersRead, slowestLetterMs: Math.round(slowestLetterMs), rebuildMs: Math.round(rebuildMs), countPlan, plans, cost, avgMs: { draw: drawMs } }, null, 2));
    // The settings row; then the playable count, and which of the 32 dates in reach (yesterday to 30 days ahead) have no Daily.
    expect(cost.hourlyJobIdle).toMatchObject({ n: 2, statements: 3 });
    expect(cost.hourlyJobIdle.rowsRead).toBeLessThanOrEqual(1 + READS_PER_ROW + 32 + READS_PER_ROW * 32);
    // The count and the Dailies left out (two dates, each with its playable row), then the numbers given, read as a
    // list and each one's row, and the Dailies left out again.
    expect(cost.drawOfTen).toMatchObject({ n: 2, statements: 3 });
    expect(cost.drawOfTen.rowsRead).toBeLessThanOrEqual(READS_PER_ROW + 2 * 2 * READS_PER_ROW + 10 + READS_PER_ROW * 10 + 2 * READS_PER_ROW);
    // Every playable initials, looked up among the Dailies and sorted: about 8 rows each by D1's count.
    expect(cost.pickDaily.rowsRead).toBeLessThanOrEqual(10 * playable);
  });
});

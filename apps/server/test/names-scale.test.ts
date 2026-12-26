// The names index at production size (#190): 2.5 million made-up names and over 5 million spellings in local D1
// (test/synthetic-names.ts), beside the dev seed. Every read of the index (names/index-queries.ts NAMES_INDEX) must
// seek an index and read only the rows it needs, however crowded the initials. Rows read, not time, is asserted: it is
// the same on any machine (part of `pnpm test`; alone: `npx vitest run test/names-scale.test.ts`).
import { ENTRY_MAX_LENGTH, chunk, matchKey, soundKey } from "@initle/core";
import { describe, expect, it } from "vitest";
import { DAILIES } from "../src/daily/dailies-repo";
import { PICK_CANDIDATES, pickDaily } from "../src/daily/schedule";
import { SOUND_ALIKES_MAX, checkEntry } from "../src/names/entry-check";
import { famousMissed } from "../src/names/famous-missed";
import { NAMES_INDEX, SPELLINGS_AMONG_MAX } from "../src/names/index-queries";
import { drawInitials } from "../src/names/initials-draw";
import { slipsOf } from "../src/names/misspelling";
import { rebuildPlayableInitialsIfDue } from "../src/names/playable-initials";
import { PLAYABLE } from "../src/names/playable-initials-repo";
import { addName, db, explain, loadNamesSeed, orm, rowsRead, sqlOf } from "./helpers";
import { seedSyntheticNames } from "./synthetic-names";

const NAMES = 2_500_000;
const SPELLINGS_AT_LEAST = 5_000_000;
/** An index seek reads about an index entry and a row per row it yields, at most this many; a scan reads millions. */
const READS_PER_ROW = 3;
/** Made-up names sharing one spelling, more than any real one has ("John Smith" has under 200 articles). */
const NAMESAKES = 250;
const MISSED_LIMIT = 10;
/** Names a ten-player room may have found between them. */
const FOUND = 400;
const FIRST_MADE_UP_WIKIDATA_ID = 2_000_000_000;
/** What makes initials playable, as migration 0032 starts it. */
const BAR = { well_known_fame: 100_000, min_well_known: 15 };

const first = async <T>(sql: string, ...binds: unknown[]) => (await db.prepare(sql).bind(...binds).first<T>())!;

/** Average ms per call of `run` over `times` calls: printed only, as a shared runner's timing varies run to run. */
async function averageMs(times: number, run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  for (let k = 0; k < times; k++) await run();
  return (performance.now() - start) / times;
}

const slipQueries = (initials: string, key: string) => chunk(slipsOf(key), SPELLINGS_AMONG_MAX).map((slips) => NAMES_INDEX.spellingsAmong(orm, initials, slips));

async function rowsReadByAll(queries: Parameters<typeof rowsRead>[0][]): Promise<number> {
  let read = 0;
  for (const query of queries) read += await rowsRead(query);
  return read;
}

describe(`the names index at ${NAMES.toLocaleString("en")} names`, () => {
  it("seeds, then every read of it seeks an index (EXPLAIN QUERY PLAN) and reads only the rows it needs", { timeout: 900_000 }, async () => {
    await loadNamesSeed();
    const seedStart = performance.now();
    await seedSyntheticNames(db, NAMES);
    const seedMs = performance.now() - seedStart;
    const { spellings } = await first<{ spellings: number }>("SELECT COUNT(*) AS spellings FROM name_spellings");
    expect(spellings).toBeGreaterThanOrEqual(SPELLINGS_AT_LEAST);

    // The most crowded places of the index: the initials with the most spellings, and under them the sound most share.
    const crowded = await first<{ initials: string; spellings: number }>("SELECT initials, COUNT(*) AS spellings FROM name_spellings GROUP BY initials ORDER BY spellings DESC LIMIT 1");
    const loudest = await first<{ sound_key: string; spellings: number }>(
      "SELECT sound_key, COUNT(*) AS spellings FROM name_spellings WHERE initials = ? AND sound_key <> '' GROUP BY sound_key ORDER BY spellings DESC LIMIT 1",
      crowded.initials,
    );
    expect(loudest.spellings).toBeGreaterThan(SOUND_ALIKES_MAX);
    const found = (await db.prepare("SELECT DISTINCT name_id FROM name_spellings WHERE initials = ? ORDER BY fame DESC LIMIT ?").bind(crowded.initials, FOUND).all<{ name_id: number }>()).results.map((r) => r.name_id);

    // A real name from the seed, a made-up one with many namesakes, and a misspelling of each.
    const real = { initials: "TS", key: matchKey("Taylor Swift"), misspelt: matchKey("Tailor Swift") };
    for (let k = 0; k < NAMESAKES; k++) await addName(FIRST_MADE_UP_WIKIDATA_ID + k, "Zebedee Quillfeather", 1000 + k);
    const shared = { initials: "ZQ", key: matchKey("Zebedee Quillfeather"), misspelt: matchKey("Zebedee Quilfeather") };

    const queries = {
      allowedName: NAMES_INDEX.allowedName(orm, real.initials, real.key),
      mostFamousSpelt: NAMES_INDEX.mostFamousSpelt(orm, real.initials, real.key),
      spellingsAmong: slipQueries(real.initials, real.misspelt)[0]!,
      spellingsSounding: NAMES_INDEX.spellingsSounding(orm, crowded.initials, loudest.sound_key, SOUND_ALIKES_MAX),
      mostFamous: NAMES_INDEX.mostFamous(orm, crowded.initials, found, MISSED_LIMIT),
      playableInitials: NAMES_INDEX.playableInitials(orm, { from: "P", before: "Q" }, BAR),
    } satisfies Record<keyof typeof NAMES_INDEX, unknown>;
    const plans: Record<string, string> = {};
    for (const [name, query] of Object.entries(queries)) {
      const plan = await explain(sqlOf(query));
      plans[name] = plan.join("; ");
      for (const step of plan) expect(`${name}: ${step}`).not.toMatch(/SCAN (names|name_spellings|name_rulings)\b/);
    }
    expect(plans.mostFamousSpelt).toMatch(/SEARCH name_spellings USING (COVERING )?INDEX name_spellings_spelling \(initials=\? AND match_key=\?\)/);
    expect(plans.spellingsAmong).toMatch(/SEARCH name_spellings EXISTS USING COVERING INDEX name_spellings_spelling \(initials=\? AND match_key=\?\)/);
    expect(plans.spellingsSounding).toMatch(/SEARCH name_spellings USING INDEX name_spellings_sound \(initials=\? AND sound_key=\?\)/);
    // The best-known names come off the index in order: no sort, so the limit stops the read.
    expect(plans.mostFamous).toMatch(/SEARCH name_spellings USING INDEX name_spellings_fame \(initials=\?\)/);
    expect(plans.mostFamous).not.toMatch(/TEMP B-TREE/);

    const read = {
      allowedName: await rowsRead(queries.allowedName),
      mostFamousSpelt: await rowsRead(queries.mostFamousSpelt),
      mostFamousSpeltByNamesakes: await rowsRead(NAMES_INDEX.mostFamousSpelt(orm, shared.initials, shared.key)),
      slipsOfAMisspelling: await rowsReadByAll(slipQueries(real.initials, real.misspelt)),
      slipsOfAMisspellingOfNamesakes: await rowsReadByAll(slipQueries(shared.initials, shared.misspelt)),
      slipsOfTheLongestEntry: await rowsReadByAll(slipQueries(crowded.initials, "x".repeat(ENTRY_MAX_LENGTH))),
      spellingsSoundingTheCommonestSound: await rowsRead(queries.spellingsSounding),
      mostFamous: await rowsRead(queries.mostFamous),
      // For comparison only: what one scan of the spellings costs.
      fullScan: (await db.prepare("SELECT COUNT(*) FROM name_spellings WHERE sound_key LIKE '%zz%'").all()).meta.rows_read,
    };

    // The check end to end, on the crowded index: accepted, corrected, not counted; and the misses of a reveal.
    expect(await checkEntry(db, real.initials, "Taylor Swift")).toMatchObject({ result: "accepted", name: "Taylor Swift" });
    expect(await checkEntry(db, real.initials, "Tailor Swift")).toMatchObject({ result: "correction", name: "Taylor Swift" });
    expect(await checkEntry(db, shared.initials, "Zebedee Quilfeather")).toMatchObject({ result: "correction", name: "Zebedee Quillfeather" });
    expect(await famousMissed(db, crowded.initials, found, MISSED_LIMIT)).toHaveLength(MISSED_LIMIT);
    const crowdedSound = await first<{ match_key: string }>("SELECT match_key FROM name_spellings WHERE initials = ? AND sound_key = ? LIMIT 1", crowded.initials, loudest.sound_key);
    expect(soundKey(crowdedSound.match_key)).toBe(loudest.sound_key);
    const ms = {
      accepted: await averageMs(200, () => checkEntry(db, real.initials, "Taylor Swift")),
      corrected: await averageMs(200, () => checkEntry(db, real.initials, "Tailor Swift")),
      notCounted: await averageMs(200, () => checkEntry(db, crowded.initials, `${crowdedSound.match_key}qq`)),
      famousMissed: await averageMs(200, () => famousMissed(db, crowded.initials, found, MISSED_LIMIT)),
    };

    // Printed for the PR: the plans, rows read and timings (local D1, so mostly the per-query overhead).
    console.info(JSON.stringify({ names: NAMES, spellings, seedMs: Math.round(seedMs), crowded, loudest, plans, rowsRead: read, avgMs: ms }, null, 2));

    const budgets = {
      allowedName: READS_PER_ROW,
      mostFamousSpelt: READS_PER_ROW * 2,
      mostFamousSpeltByNamesakes: READS_PER_ROW * (NAMESAKES + 1),
      // A slip that isn't a spelling reads nothing; one that is reads its index entry.
      slipsOfAMisspelling: READS_PER_ROW,
      slipsOfAMisspellingOfNamesakes: READS_PER_ROW,
      slipsOfTheLongestEntry: READS_PER_ROW,
      // One spelling past the most it returns, to know there are too many, however many share the sound.
      spellingsSoundingTheCommonestSound: READS_PER_ROW * (SOUND_ALIKES_MAX + 2),
      // The found names are read once from the list given and skipped once in the index.
      mostFamous: FOUND + READS_PER_ROW * (MISSED_LIMIT + FOUND),
    };
    for (const [name, reads] of Object.entries(budgets)) expect(read[name as keyof typeof budgets], name).toBeLessThanOrEqual(reads);
  });
  it("derives the playable initials a first letter at a time, then draws and picks Dailies by seeks", { timeout: 300_000 }, async () => {
    const letterReads: Record<string, number> = {};
    let slowestLetterMs = 0;
    for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      const start = performance.now();
      letterReads[letter] = await rowsRead(NAMES_INDEX.playableInitials(orm, { from: letter, before: String.fromCharCode(letter.charCodeAt(0) + 1) }, BAR));
      slowestLetterMs = Math.max(slowestLetterMs, performance.now() - start);
    }
    const { spellings } = await first<{ spellings: number }>("SELECT COUNT(*) AS spellings FROM name_spellings");
    const allLettersRead = Object.values(letterReads).reduce((sum, read) => sum + read, 0);
    // Each spelling's index entry is read once, by one letter, and no table row.
    expect(allLettersRead).toBeLessThanOrEqual(spellings + 26);
    expect(Math.max(...Object.values(letterReads))).toBeLessThan(spellings / 5);
    const countPlan = (await explain(sqlOf(NAMES_INDEX.playableInitials(orm, { from: "P", before: "Q" }, BAR)))).join("; ");
    expect(countPlan).toMatch(/SEARCH name_spellings USING COVERING INDEX name_spellings_fame \(initials>\? AND initials<\?\)/);

    const rebuildStart = performance.now();
    const playable = await rebuildPlayableInitialsIfDue(db, Date.now());
    const rebuildMs = performance.now() - rebuildStart;
    expect(playable).toBeGreaterThan(PICK_CANDIDATES);

    // Ten years of Dailies already picked, then one more.
    const YEARS_PLAYED_DAYS = 3_650;
    await db
      .prepare(
        `WITH RECURSIVE day(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM day WHERE k < ?1)
         INSERT INTO dailies (daily_date, initials) SELECT date('2027-01-01', '+' || k || ' days'), (SELECT initials FROM playable_initials WHERE draw_number = 1 + k % ?2) FROM day`,
      )
      .bind(YEARS_PLAYED_DAYS, playable)
      .run();
    const draw = await drawInitials(db, PICK_CANDIDATES);
    const candidates = draw.result === "drawn" ? draw.initials : [];
    expect(new Set(candidates).size).toBe(PICK_CANDIDATES);
    expect(await pickDaily(db, "2037-06-01")).toMatchObject({ result: "picked" });

    const queries = {
      settings: PLAYABLE.settings(orm),
      count: PLAYABLE.count(orm),
      byDrawNumbers: PLAYABLE.byDrawNumbers(orm, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      byDate: DAILIES.byDate(orm, "2037-06-01"),
      datesWithout: DAILIES.datesWithout(orm, ["2037-06-01", "2037-06-02", "2037-06-03", "2037-06-04"]),
      pickAmong: DAILIES.pickAmong(orm, "2037-06-02", candidates, "2036-06-02"),
    } satisfies Record<keyof typeof PLAYABLE | keyof typeof DAILIES, unknown>;
    const plans: Record<string, string> = {};
    for (const [name, query] of Object.entries(queries)) {
      const plan = await explain(sqlOf(query));
      plans[name] = plan.join("; ");
      for (const step of plan) expect(`${name}: ${step}`).not.toMatch(/SCAN (playable_initials|dailies)\b/);
    }
    const read = {
      settings: await rowsRead(queries.settings),
      playableCount: await rowsRead(queries.count),
      drawOfPickCandidates: await rowsRead(PLAYABLE.byDrawNumbers(orm, Array.from({ length: PICK_CANDIDATES }, (_, k) => k + 1))),
      drawOfTen: await rowsRead(queries.byDrawNumbers),
      datesWithout: await rowsRead(queries.datesWithout),
      pickAmong: (await queries.pickAmong.run()).meta.rows_read,
    };
    const ms = {
      draw: await averageMs(200, () => drawInitials(db, 10)),
    };
    console.info(JSON.stringify({ spellings, playable, playableInitialsRowsRead: allLettersRead, slowestLetterMs: Math.round(slowestLetterMs), rebuildMs: Math.round(rebuildMs), countPlan, plans, rowsRead: read, avgMs: ms }, null, 2));
    // An hour of the job when nothing is asked for: the settings row, and which dates have no Daily.
    expect(read.settings + read.datesWithout).toBeLessThanOrEqual(1 + 4 + READS_PER_ROW * 4);
    expect(read.playableCount).toBeLessThanOrEqual(READS_PER_ROW);
    // The numbers given are read as a list, then each one's row.
    expect(read.drawOfTen).toBeLessThanOrEqual(10 + READS_PER_ROW * 10);
    expect(read.datesWithout).toBeLessThanOrEqual(4 + READS_PER_ROW * 4);
    expect(read.pickAmong).toBeLessThanOrEqual(PICK_CANDIDATES + READS_PER_ROW * PICK_CANDIDATES);
  });
});

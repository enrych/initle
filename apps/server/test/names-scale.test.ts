// The names index at production size (#190): 2.5 million made-up names and over 5 million spellings in local D1
// (test/synthetic-names.ts), beside the dev seed. Every read of the index (names/index-queries.ts NAMES_INDEX) must
// seek an index and read only the rows it needs, however crowded the initials. Rows read, not time, is asserted: it is
// the same on any machine (part of `pnpm test`; alone: `npx vitest run test/names-scale.test.ts`).
import { ENTRY_MAX_LENGTH, chunk, matchKey, soundKey } from "@initle/core";
import { describe, expect, it } from "vitest";
import { SOUND_ALIKES_MAX, checkEntry } from "../src/names/entry-check";
import { famousMissed } from "../src/names/famous-missed";
import { NAMES_INDEX, SPELLINGS_AMONG_MAX } from "../src/names/index-queries";
import { slipsOf } from "../src/names/misspelling";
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
    // With every name well known, that sound has more spellings than the search will tell apart.
    await db.prepare("UPDATE name_settings SET well_known_fame = 0").run();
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
      mostFamousWellKnown: NAMES_INDEX.mostFamousWellKnown(orm, crowded.initials, found, MISSED_LIMIT),
    } satisfies Record<keyof typeof NAMES_INDEX, unknown>;
    const plans: Record<string, string> = {};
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
    expect(plans.mostFamousWellKnown).toMatch(/SEARCH name_spellings USING INDEX name_spellings_fame \(initials=\?\)/);
    expect(plans.mostFamousWellKnown).not.toMatch(/TEMP B-TREE/);

    const read = {
      allowedName: await rowsRead(queries.allowedName),
      mostFamousSpelt: await rowsRead(queries.mostFamousSpelt),
      mostFamousSpeltByNamesakes: await rowsRead(NAMES_INDEX.mostFamousSpelt(orm, shared.initials, shared.key)),
      slipsOfAMisspelling: await rowsReadByAll(slipQueries(real.initials, real.misspelt)),
      slipsOfAMisspellingOfNamesakes: await rowsReadByAll(slipQueries(shared.initials, shared.misspelt)),
      slipsOfTheLongestEntry: await rowsReadByAll(slipQueries(crowded.initials, "x".repeat(ENTRY_MAX_LENGTH))),
      spellingsSoundingTheCommonestSound: await rowsRead(queries.spellingsSounding),
      mostFamousWellKnown: await rowsRead(queries.mostFamousWellKnown),
      // For comparison only: what one scan of the spellings costs.
      fullScan: (await db.prepare("SELECT COUNT(*) FROM name_spellings WHERE sound_key LIKE '%zz%'").all()).meta.rows_read,
    };

    // The check end to end, on the crowded index: accepted, corrected, not counted; and the misses of a reveal.
    expect(await checkEntry(db, { initials: real.initials, text: "Taylor Swift" }, 0)).toMatchObject({ result: "accepted", name: "Taylor Swift" });
    expect(await checkEntry(db, { initials: real.initials, text: "Tailor Swift" }, 0)).toMatchObject({ result: "corrected", name: "Taylor Swift" });
    expect(await checkEntry(db, { initials: shared.initials, text: "Zebedee Quilfeather" }, 0)).toMatchObject({ result: "corrected", name: "Zebedee Quillfeather" });
    expect(await famousMissed(db, crowded.initials, found)).toHaveLength(MISSED_LIMIT);
    const crowdedSound = await first<{ match_key: string }>("SELECT match_key FROM name_spellings WHERE initials = ? AND sound_key = ? LIMIT 1", crowded.initials, loudest.sound_key);
    expect(soundKey(crowdedSound.match_key)).toBe(loudest.sound_key);
    const ms = {
      accepted: await averageMs(200, () => checkEntry(db, { initials: real.initials, text: "Taylor Swift" }, 0)),
      corrected: await averageMs(200, () => checkEntry(db, { initials: real.initials, text: "Tailor Swift" }, 0)),
      notCounted: await averageMs(200, () => checkEntry(db, { initials: crowded.initials, text: `${crowdedSound.match_key}qq` }, 0)),
      famousMissed: await averageMs(200, () => famousMissed(db, crowded.initials, found)),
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
      mostFamousWellKnown: FOUND + READS_PER_ROW * (MISSED_LIMIT + FOUND),
    };
    for (const [name, reads] of Object.entries(budgets)) expect(read[name as keyof typeof budgets], name).toBeLessThanOrEqual(reads);
  });
});

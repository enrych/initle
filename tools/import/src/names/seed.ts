// The dev and test seed of the names data: the best-known entities of each allowed Wikidata class, picked from a
// build, so the seed has exactly the import's rules, classes and views. Written as SQL that the local and e2e D1 load;
// never applied to production, which the full import fills.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { recountWellKnownSql, sql } from "@initle/db";
import { statement } from "../sql-literals";
import { type BuiltName, readBuiltNames } from "./build";
import { entitiesSql } from "./entities-sql";
import { ALLOWED_WIKIDATA_CLASSES } from "./name-wikidata-classes";

const SEED_FILE = join(import.meta.dirname, "..", "..", "..", "..", "apps", "server", "seeds", "names.sql");
const PER_CLASS = 200;

export async function seedStep(batchDir: string): Promise<void> {
  const best = ALLOWED_WIKIDATA_CLASSES.map(() => [] as BuiltName[]);
  for await (const name of readBuiltNames(batchDir)) {
    for (const index of name.wikidataClasses) keepBest(best[index]!, name);
  }
  const picked = [...new Map(best.flat().map((name) => [name.wikidataId, name])).values()].sort((a, b) => a.wikidataId - b.wikidataId);
  await writeFile(SEED_FILE, seedSql(picked));
  console.log(`Wrote ${SEED_FILE}: ${picked.length} entities, ${picked.reduce((sum, n) => sum + n.aliases.length, 0)} aliases.`);
}

/** Keeps `name` among the PER_CLASS best known, most viewed first. */
function keepBest(best: BuiltName[], name: BuiltName): void {
  if (best.length === PER_CLASS && best.at(-1)!.wikipediaViews >= name.wikipediaViews) return;
  const at = best.findIndex((n) => n.wikipediaViews < name.wikipediaViews);
  best.splice(at === -1 ? best.length : at, 0, name);
  if (best.length > PER_CLASS) best.pop();
}

function seedSql(names: readonly BuiltName[]): string {
  const header = [
    "-- The names data's dev and test seed, written by `pnpm --filter @initle/import run names seed <batch>`: the 200",
    "-- best-known entities of each allowed Wikidata class, from a full build. Loaded into the local and e2e D1 only.",
    // apps/server/scripts/seed-names.mjs reads this line: a dev database with more entities holds a full import.
    `-- Entities: ${names.length}`,
  ];
  // The seed's entities are all there is in a dev or test database: every initials is recounted.
  return [...header, ...entitiesSql(names), statement(recountWellKnownSql(sql`true`))].join("\n") + "\n";
}

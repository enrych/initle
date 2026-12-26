// The dev and test seed of the names index: the best-known names of each allowed class, picked from a build, so the
// seed has exactly the index's rules, classes and fame. Written as SQL that the local and e2e D1 load; never applied
// to production, which the full import fills.
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { type BuiltName, NAMES_FILE } from "./build";
import { ALLOWED_CLASSES } from "./classes";
import { namesSql } from "./names-sql";

export const SEED_FILE = join(import.meta.dirname, "..", "..", "..", "..", "apps", "server", "seeds", "names.sql");
const PER_CLASS = 200;

export async function seedStep(batchDir: string): Promise<void> {
  const best = ALLOWED_CLASSES.map(() => [] as BuiltName[]);
  for await (const line of createInterface({ input: createReadStream(join(batchDir, NAMES_FILE)).pipe(createGunzip()), crlfDelay: Infinity })) {
    const name = JSON.parse(line) as BuiltName;
    for (const index of name.classes) keepBest(best[index]!, name);
  }
  const picked = [...new Map(best.flat().map((name) => [name.wikidataId, name])).values()].sort((a, b) => a.wikidataId - b.wikidataId);
  await writeFile(SEED_FILE, seedSql(picked));
  console.log(`Wrote ${SEED_FILE}: ${picked.length} names, ${picked.reduce((sum, n) => sum + n.spellings.length, 0)} spellings.`);
}

/** Keeps `name` among the PER_CLASS best known, most famous first. */
function keepBest(best: BuiltName[], name: BuiltName): void {
  if (best.length === PER_CLASS && best.at(-1)!.fame >= name.fame) return;
  const at = best.findIndex((n) => n.fame < name.fame);
  best.splice(at === -1 ? best.length : at, 0, name);
  if (best.length > PER_CLASS) best.pop();
}

function seedSql(names: readonly BuiltName[]): string {
  const header = [
    "-- The names index's dev and test seed, written by `pnpm --filter @initle/import run names seed <batch>`: the 200",
    "-- best-known names of each allowed class, from a full build. Loaded into the local and e2e D1 only.",
  ];
  return [...header, ...namesSql(names)].join("\n") + "\n";
}

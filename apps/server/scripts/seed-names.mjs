// Loads the names seed into the local D1 for `pnpm dev`, unless that database already holds more entities than the
// seed: then it holds a full import (`names publish --local`), and the seed would only write its older copy of some of
// those entities over it. Usage, from apps/server: node scripts/seed-names.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SEED_FILE = "seeds/names.sql";
// The import writes this line into the seed's header (tools/import/src/names/seed.ts).
const SEED_ENTITIES = /^-- Entities: (\d+)$/m;

const seedEntities = Number(SEED_ENTITIES.exec(readFileSync(SEED_FILE, "utf8"))?.[1]);
if (!seedEntities) throw new Error(`${SEED_FILE} has no "-- Entities: N" line: write it again with the import's names seed step.`);
const [answer] = JSON.parse(wrangler(["--json", "--command", "SELECT COUNT(*) AS entities FROM entities"]));
const entities = answer.results[0].entities;
if (entities > seedEntities) console.log(`The local D1 has ${entities} entities, more than the seed's ${seedEntities}: a full import, so the seed isn't loaded.`);
else execFileSync("wrangler", ["d1", "execute", "DB", "--local", "--file", SEED_FILE], { stdio: "inherit" });

function wrangler(args) {
  return execFileSync("wrangler", ["d1", "execute", "DB", "--local", ...args], { encoding: "utf8" });
}

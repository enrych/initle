// Loads the names seed into the local D1 for `pnpm dev`, unless that database already holds more names than the seed:
// then it holds a full index (`names publish --local`), and the seed would only write its older copy of some of those
// names over it. Usage, from apps/server: node scripts/seed-names.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SEED_FILE = "seeds/names.sql";
// The import writes this line into the seed's header (tools/import/src/names/seed.ts).
const SEED_NAMES = /^-- Names: (\d+)$/m;

const seedNames = Number(SEED_NAMES.exec(readFileSync(SEED_FILE, "utf8"))?.[1]);
if (!seedNames) throw new Error(`${SEED_FILE} has no "-- Names: N" line: write it again with the import's names seed step.`);
const [answer] = JSON.parse(wrangler(["--json", "--command", "SELECT COUNT(*) AS names FROM names"]));
const names = answer.results[0].names;
if (names > seedNames) console.log(`The local D1 has ${names} names, more than the seed's ${seedNames}: a full index, so the seed isn't loaded.`);
else execFileSync("wrangler", ["d1", "execute", "DB", "--local", "--file", SEED_FILE], { stdio: "inherit" });

function wrangler(args) {
  return execFileSync("wrangler", ["d1", "execute", "DB", "--local", ...args], { encoding: "utf8" });
}

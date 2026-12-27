// The names index's import: `pnpm --filter @initle/import run names <step>`. README.md, "Names index", has the steps.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Database, PRODUCTION } from "../d1";
import { buildStep, sqlStep } from "./build";
import { fetchStep } from "./fetch";
import { publishStep } from "./publish";
import { seedStep } from "./seed";

const USAGE = `Usage: pnpm --filter @initle/import run names <step>
  fetch   --dump YYYYMMDD                 English Wikipedia's dump of that date, Wikidata's classes, a year of page views
  build   [--out DIR] [--local]           the batch: SQL files, names.jsonl.gz, review.md (reads today's puzzles from D1)
  sql     <batch dir>                     the SQL files again from a build's names.jsonl.gz, after a schema change
  seed    <batch dir>                     the dev and test seed (apps/server/seeds/names.sql), from a build
  publish <batch dir> [--remote | --local [--persist-to DIR]]   writes the batch to D1 (a dry run without either);
          --persist-to names another checkout's dev database (its apps/server/.wrangler/state)`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { dump: { type: "string" }, out: { type: "string" }, local: { type: "boolean" }, remote: { type: "boolean" }, "persist-to": { type: "string" } },
});
const [step, ...args] = positionals;
/** D1 is read from production unless --local; it's only ever written by publish, after confirmation. */
const db: Database = flags.local ? { where: "local", persistTo: persistTo() } : PRODUCTION;

async function main(): Promise<void> {
  switch (step) {
    case "fetch":
      return fetchStep({ dumpDate: dumpDate(), today: new Date().toISOString().slice(0, 10) });
    case "build":
      return buildStep({ out: flags.out, db });
    case "sql":
      return sqlStep(batchDir());
    case "seed":
      return seedStep(batchDir());
    case "publish":
      return publishStep(batchDir(), { db, target: publishTarget() });
    default:
      throw new Error(USAGE);
  }
}

function dumpDate(): string {
  if (!flags.dump || !/^20[0-9]{6}$/.test(flags.dump)) throw new Error("Name the English Wikipedia dump: --dump YYYYMMDD (see https://dumps.wikimedia.org/enwiki/).");
  return flags.dump;
}

/** The dev database's state directory given with --local, made absolute: wrangler runs from apps/server. */
function persistTo(): string | null {
  const dir = flags["persist-to"];
  if (dir === undefined) return null;
  if (!flags.local) throw new Error("--persist-to names a dev database: add --local.");
  return resolve(dir);
}

function batchDir(): string {
  if (!args[0]) throw new Error("Name the batch directory.");
  return resolve(args[0]);
}

/** The database publish applies to after confirmation, or null to write the files only. */
function publishTarget(): Database | null {
  if (flags.remote && flags.local) throw new Error("Pick --remote or --local, not both.");
  if (flags.remote) return PRODUCTION;
  if (flags.local) return db;
  return null;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

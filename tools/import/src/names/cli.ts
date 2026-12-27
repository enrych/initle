// The names index's import: `pnpm --filter @initle/import run names <step>`. README.md, "Names index", has the steps.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { WELL_KNOWN_FAME } from "@initle/core";
import type { Database } from "../d1";
import { buildStep } from "./build";
import { fetchStep } from "./fetch";
import { publishStep } from "./publish";
import { seedStep } from "./seed";

const USAGE = `Usage: pnpm --filter @initle/import run names <step>
  fetch   --dump YYYYMMDD                 English Wikipedia's dump of that date, Wikidata's classes, a year of page views
  build   [--out DIR] [--local] [--well-known-fame N]   the batch: SQL files, names.jsonl.gz, review.md (reads today's puzzles from D1)
  seed    <batch dir>                     the dev and test seed (apps/server/seeds/names.sql), from a build
  publish <batch dir> [--remote | --local]   writes the batch to D1 (a dry run without either)`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { dump: { type: "string" }, out: { type: "string" }, local: { type: "boolean" }, remote: { type: "boolean" }, "well-known-fame": { type: "string" } },
});
const [step, ...args] = positionals;
/** D1 is read from production unless --local; it's only ever written by publish, after confirmation. */
const db: Database = flags.local ? "local" : "remote";

async function main(): Promise<void> {
  switch (step) {
    case "fetch":
      return fetchStep({ dumpDate: dumpDate(), today: new Date().toISOString().slice(0, 10) });
    case "build":
      return buildStep({ out: flags.out, db, wellKnownFame: wellKnownFame() });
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

/** The fame bar of the common-word rule: core's default, or the owner's setting if it has changed in production. */
function wellKnownFame(): number {
  const flag = flags["well-known-fame"];
  if (flag === undefined) return WELL_KNOWN_FAME;
  if (!/^[0-9]+$/.test(flag)) throw new Error(`--well-known-fame takes a whole number, not "${flag}".`);
  return Number(flag);
}

function batchDir(): string {
  if (!args[0]) throw new Error("Name the batch directory.");
  return resolve(args[0]);
}

/** The database publish applies to after confirmation, or null to write the files only. */
function publishTarget(): Database | null {
  if (flags.remote && flags.local) throw new Error("Pick --remote or --local, not both.");
  if (flags.remote) return "remote";
  if (flags.local) return "local";
  return null;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

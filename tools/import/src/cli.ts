// The import tool's commands. README.md explains each step and when to run it.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildStep } from "./build";
import type { Database } from "./d1";
import { fetchStep } from "./fetch";
import { choosePacks } from "./packs";
import { publishStep } from "./publish";
import { reviewStep } from "./review";

const USAGE = `Usage: pnpm --filter @initle/import import <step>
  fetch   <pack…|all> [--refresh] [--bulk] [--floor N]
  build   <pack…|all> [--threshold N] [--limit N] [--out DIR] [--local]
  review  <batch dir> [--local]
  publish <batch dir> [--remote | --local]`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: {
    refresh: { type: "boolean" },
    bulk: { type: "boolean" },
    floor: { type: "string" },
    threshold: { type: "string" },
    limit: { type: "string" },
    out: { type: "string" },
    local: { type: "boolean" },
    remote: { type: "boolean" },
  },
});
const [step, ...args] = positionals;
/** D1 is read from production unless --local; it's only ever written by publish, after confirmation. */
const db: Database = flags.local ? "local" : "remote";

async function main(): Promise<void> {
  switch (step) {
    case "fetch":
      return fetchStep(choosePacks(args), { refresh: flags.refresh, bulk: flags.bulk, floor: atLeastOne(flags.floor) });
    case "build":
      return buildStep(choosePacks(args), { threshold: atLeastOne(flags.threshold), limit: atLeastOne(flags.limit), out: flags.out, db });
    case "review":
      return reviewStep(batchDir(), db);
    case "publish":
      if (flags.remote && flags.local) throw new Error("Pick --remote or --local, not both.");
      return publishStep(batchDir(), { db, target: flags.remote ? "remote" : flags.local ? "local" : null });
    default:
      throw new Error(USAGE);
  }
}

function batchDir(): string {
  if (!args[0]) throw new Error("Name the batch directory.");
  return resolve(args[0]);
}

function atLeastOne(flag: string | undefined): number | undefined {
  return flag === undefined ? undefined : Math.max(1, Number.parseInt(flag, 10));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

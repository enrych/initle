// The settings whose change rewrites stored data: `pnpm --filter @initle/import run settings <step>`. README.md,
// "Well-known counts", has the steps. Every other setting is changed in D1 directly (the repo's README).
import { parseArgs } from "node:util";
import { QueryBuilder, WELL_KNOWN_MIN_VIEWS_SETTING, eq, settings } from "@initle/db";
import { confirmed } from "../confirm";
import { type Database, announceReads, applyStatements, databaseOf, nameOf, readRows } from "../d1";
import { recountAllInitials } from "../initials/recount";
import { minViewsSettingSql, parseMinViews } from "./settings-sql";

const USAGE = `Usage: pnpm --filter @initle/import run settings <step> [--local [--persist-to DIR]]
  set-well-known-min-views <views>             the views a year from which an entity is well known, then every
                                               initials' well_known_count recounted`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { local: { type: "boolean" }, "persist-to": { type: "string" } },
});
const [step, value] = positionals;
/** Production unless --local; written only after a typed confirmation. */
const db: Database = databaseOf(flags);

async function main(): Promise<void> {
  switch (step) {
    case "set-well-known-min-views":
      return setWellKnownMinViews(parseMinViews(value));
    default:
      throw new Error(USAGE);
  }
}

async function setWellKnownMinViews(minViews: number): Promise<void> {
  const current = await readSetting(WELL_KNOWN_MIN_VIEWS_SETTING);
  const statement = minViewsSettingSql(minViews);
  console.log(`${WELL_KNOWN_MIN_VIEWS_SETTING}: ${current} → ${minViews}\n${statement}`);
  if (!(await confirmed("decide", `Apply this to the ${nameOf(db)} database, then recount every initials?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  await applyStatements([statement], db);
  console.log("Applied. Until the recount ends, initials not yet recounted keep their count by the old value.");
  await recountAllInitials(db);
}

async function readSetting(name: string): Promise<string> {
  announceReads(db);
  const [row] = await readRows<{ value: string }>(new QueryBuilder().select({ value: settings.value }).from(settings).where(eq(settings.name, name)), db);
  if (!row) throw new Error(`No setting ${name}: apply the migrations first.`);
  return row.value;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

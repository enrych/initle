// The initials' stored counts: `pnpm --filter @initle/import run initials <step>`. README.md, "Well-known counts",
// has the steps.
import { parseArgs } from "node:util";
import { confirmed } from "../confirm";
import { type Database, databaseOf, nameOf } from "../d1";
import { recountAllInitials } from "./recount";

const USAGE = `Usage: pnpm --filter @initle/import run initials <step> [--local [--persist-to DIR]]
  recount                                      every initials' well_known_count, in slices`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { local: { type: "boolean" }, "persist-to": { type: "string" } },
});
const [step] = positionals;
/** Production unless --local; written only after a typed confirmation. */
const db: Database = databaseOf(flags);

async function main(): Promise<void> {
  switch (step) {
    case "recount":
      return recount();
    default:
      throw new Error(USAGE);
  }
}

async function recount(): Promise<void> {
  if (!(await confirmed("decide", `Recount every initials' well_known_count on the ${nameOf(db)} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  await recountAllInitials(db);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

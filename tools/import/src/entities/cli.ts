// The owner's hand-made entities: `pnpm --filter @initle/import run entities <step>`. README.md, "Entities added by
// hand", has the steps.
import { parseArgs } from "node:util";
import { applyWhenConfirmed } from "../confirm";
import { type Database, announceReads, databaseOf } from "../d1";
import { manualEntitySql } from "./manual-entity-sql";
import { readNewEntity } from "./new-entity";

const USAGE = `Usage: pnpm --filter @initle/import run entities <step> [--local [--persist-to DIR]]
  add --label "As Written" --class <entity class> [--description "What it is"]
                                               a live manual entity, its label its one alias under its initials`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: "boolean" },
    "persist-to": { type: "string" },
    label: { type: "string" },
    class: { type: "string" },
    description: { type: "string" },
  },
});
const [step] = positionals;
/** Production unless --local; written only after a typed confirmation. */
const db: Database = databaseOf(flags);

async function main(): Promise<void> {
  switch (step) {
    case "add":
      return addEntity();
    default:
      throw new Error(USAGE);
  }
}

async function addEntity(): Promise<void> {
  announceReads(db);
  const newEntity = await readNewEntity({ label: flags.label, class: flags.class, description: flags.description }, db);
  await applyWhenConfirmed(manualEntitySql(newEntity), "decide", db);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

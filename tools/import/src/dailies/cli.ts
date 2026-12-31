// The owner's Dailies: `pnpm --filter @initle/import run dailies <step>`. README.md, "Dailies", has the steps.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { dayDate, dayNumber } from "@initle/core";
import { QueryBuilder, dailies, eq, gte, initials, sql } from "@initle/db";
import { confirmed } from "../confirm";
import { type Database, PRODUCTION, announceReads, applySql, nameOf, readRows } from "../d1";
import { type ChoiceInDatabase, type DailyChoice, parseDailyChoice, requireSettable, setDailySql } from "./dailies-sql";

const USAGE = `Usage: pnpm --filter @initle/import run dailies <step> [--remote | --local [--persist-to DIR]]
  list                          the Dailies from today (UTC) on
  set <YYYY-MM-DD> <INITIALS>   make the initials that date's Daily: written to a SQL file, applied with --remote or
                                --local after you type the confirmation (a dry run without either)
Reads production unless --local.`;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: { local: { type: "boolean" }, remote: { type: "boolean" }, "persist-to": { type: "string" } },
});
const [step, dateText, initialsText] = positionals;
/** D1 is read from production unless --local; it's only ever written by set, after confirmation. */
const db: Database = flags.local ? { where: "local", persistTo: flags["persist-to"] ? resolve(flags["persist-to"]) : null } : PRODUCTION;

async function main(): Promise<void> {
  switch (step) {
    case "list":
      return listDailies();
    case "set":
      return setDaily();
    default:
      throw new Error(USAGE);
  }
}

async function listDailies(): Promise<void> {
  announceReads(db);
  const query = new QueryBuilder()
    .select({ daily_date: dailies.daily_date, initials: initials.initials })
    .from(dailies)
    .innerJoin(initials, eq(initials.id, dailies.initials_id))
    .where(gte(dailies.daily_date, dayDate(dayNumber(Date.now()))))
    .orderBy(dailies.daily_date);
  console.table(await readRows(query, db));
}

async function setDaily(): Promise<void> {
  if (!dateText || !initialsText) throw new Error(USAGE);
  const choice = parseDailyChoice(dateText, initialsText, Date.now());
  requireSettable(choice, await readChoice(choice));
  const file = join(await mkdtemp(join(tmpdir(), "initle-daily-")), "daily.sql");
  await writeFile(file, setDailySql(choice) + "\n");
  console.log(`${choice.date}: ${choice.initials}, written to ${file}`);
  const target = writeTarget();
  if (!target) {
    console.log("Dry run: nothing applied. To apply: run again with --remote (asks to confirm).");
    return;
  }
  if (!(await confirmed("set", `Make ${choice.initials} the Daily of ${choice.date} on the ${nameOf(target)} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  applySql(file, target);
}

async function readChoice(choice: DailyChoice): Promise<ChoiceInDatabase> {
  announceReads(db);
  const query = sql`SELECT (SELECT id FROM initials WHERE initials = ${choice.initials}) AS initialsId,
    (SELECT COUNT(*) FROM daily_games WHERE daily_date = ${choice.date}) AS games`;
  const [found] = await readRows<ChoiceInDatabase>(query, db);
  return found!;
}

/** The database set applies to after confirmation, or null to write the file only. */
function writeTarget(): Database | null {
  if (flags.remote && flags.local) throw new Error("Pick --remote or --local, not both.");
  if (flags.remote) return PRODUCTION;
  if (flags.local) return db;
  return null;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

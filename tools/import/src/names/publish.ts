// Publish: a names batch written to D1, its SQL files in order, after a typed confirmation. Each file upserts its
// names by Wikidata item (a name keeps its id across imports) and replaces their spellings, so every file can be
// applied again; the files applied are recorded in the batch, and a run stopped partway (a lost connection, a daily
// limit) carries on from the first file not applied. Without a target it is a dry run: the plan only.
import { appendFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface as createPrompt } from "node:readline/promises";
import { asc, getTableConfig, gt, names, nameSpellings, QueryBuilder, sql } from "@initle/db";
import { createHash } from "node:crypto";
import { applySql, type Database, nameOf, readRows } from "../d1";
import { columnName, statement, tableName } from "../sql-literals";
import { type BuiltName, readBuiltNames } from "./build";

// Under D1's 50 MB result: ids only.
const IDS_PER_READ = 500_000;
const IDS_PER_STATEMENT = 5_000;
const UNLIST_FILE = "unlist.sql";
const NAMES_SHOWN = 3;

type PublishPlan = { files: string[]; names: number; spellings: number; unlisted: number; shown: BuiltName[] };

export async function publishStep(dir: string, { db, target }: { db: Database; target: Database | null }): Promise<void> {
  const unlisted = await unlistedNames(dir, db);
  await rm(join(dir, UNLIST_FILE), { force: true });
  // wrangler refuses a file with no statements, so there is no unlist file when nothing is unlisted.
  if (unlisted.length) await writeFile(join(dir, UNLIST_FILE), unlistSql(unlisted));
  const plan = await planOf(dir, unlisted.length);
  printPlan(plan);
  if (!target) {
    console.log("Dry run: nothing applied. To publish: run again with --remote (asks to confirm).");
    return;
  }
  const applied = await appliedFiles(dir, target);
  const toApply = plan.files.filter((file) => !applied.has(file));
  if (!toApply.length) {
    console.log(`Every file is already applied to ${nameOf(target)} (${progressFile(target)}); delete it to publish again.`);
    return;
  }
  if (!(await confirmed(`publish ${toApply.length}`, `Apply ${toApply.length} of ${plan.files.length} files to the ${nameOf(target)} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  for (const file of toApply) {
    applySql(join(dir, file), target);
    await appendFile(join(dir, progressFile(target)), `${file}\n`);
    console.log(`Applied ${file}.`);
  }
}

/**
 * The SQL that takes names the batch no longer has (an article deleted, a class no longer allowed) out of the index:
 * their spellings are deleted, so no lookup finds them, but the name rows stay, because a find or a ruling may refer
 * to one (those references are ON DELETE RESTRICT) and a name's id never changes.
 */
export function unlistSql(wikidataIds: readonly number[]): string {
  const statements = [];
  for (let i = 0; i < wikidataIds.length; i += IDS_PER_STATEMENT) {
    const ids = sql.raw(wikidataIds.slice(i, i + IDS_PER_STATEMENT).join(", "));
    const unlistedNames = sql`SELECT ${columnName(names.id)} FROM ${tableName(names)} WHERE ${columnName(names.wikidata_id)} IN (${ids})`;
    statements.push(statement(sql`DELETE FROM ${tableName(nameSpellings)} WHERE ${columnName(nameSpellings.name_id)} IN (${unlistedNames})`));
  }
  return statements.join("\n") + "\n";
}

/** The Wikidata items D1 has a name for that the batch hasn't. */
async function unlistedNames(dir: string, db: Database): Promise<number[]> {
  const batch = new Set<number>();
  for await (const name of readBuiltNames(dir)) batch.add(name.wikidataId);
  const unlisted: number[] = [];
  for (let after = 0; ; ) {
    const rows = await readRows<{ id: number; wikidata_id: number }>(
      new QueryBuilder().select({ id: names.id, wikidata_id: names.wikidata_id }).from(names).where(gt(names.id, after)).orderBy(asc(names.id)).limit(IDS_PER_READ),
      db,
    );
    for (const row of rows) if (!batch.has(row.wikidata_id)) unlisted.push(row.wikidata_id);
    if (rows.length < IDS_PER_READ) return unlisted;
    after = rows.at(-1)!.id;
  }
}

async function planOf(dir: string, unlisted: number): Promise<PublishPlan> {
  const files = (await readdir(dir)).filter((file) => /^names-\d+\.sql$/.test(file)).sort();
  const plan: PublishPlan = { files: unlisted ? [...files, UNLIST_FILE] : files, names: 0, spellings: 0, unlisted, shown: [] };
  for await (const name of readBuiltNames(dir)) {
    plan.names++;
    plan.spellings += name.spellings.length;
    if (plan.shown.length < NAMES_SHOWN) plan.shown.push(name);
  }
  return plan;
}

function printPlan(plan: PublishPlan): void {
  console.log(`${plan.files.length} files: ${plan.names} names and ${plan.spellings} spellings upserted; ${plan.unlisted} names D1 has that the batch hasn't lose their spellings.`);
  console.log(`D1 rows written, at most: ${rowsWrittenAtMost(plan)} (each row counts once per index it's in).`);
  for (const name of plan.shown) console.log(`  Q${name.wikidataId} ${name.name} (fame ${name.fame}): ${name.spellings.map((s) => `${s.initials}:${s.matchKey}`).join(", ")}`);
}

/** D1 counts a row written once for the table and once for each index; an unchanged spelling is still rewritten. */
function rowsWrittenAtMost(plan: PublishPlan): number {
  const writesPerRow = (table: typeof names | typeof nameSpellings) => 1 + getTableConfig(table).indexes.length;
  return plan.names * writesPerRow(names) + plan.spellings * writesPerRow(nameSpellings);
}

async function appliedFiles(dir: string, target: Database): Promise<Set<string>> {
  try {
    return new Set((await readFile(join(dir, progressFile(target)), "utf8")).split("\n").filter(Boolean));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
}

/** The record of files applied, one per database: applied-remote.txt, applied-local.txt, applied-local-<state dir hash>.txt. */
function progressFile(target: Database): string {
  if (target.where === "remote" || !target.persistTo) return `applied-${target.where}.txt`;
  return `applied-local-${createHash("sha256").update(target.persistTo).digest("hex").slice(0, 8)}.txt`;
}

async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createPrompt({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}

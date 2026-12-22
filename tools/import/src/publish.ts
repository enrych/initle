// Publish: a reviewed batch → publish.sql (publish-1.sql, publish-2.sql, … for a big one), applied only on --remote
// (or --local) and a typed confirmation. The SQL goes through the guards of migrations 0010-0020:
//   - INSERTs, never OR REPLACE / OR IGNORE (which would bypass or hide the guards), each skipped if D1 has its source
//     already, so a file applied twice, or a run stopped halfway and started again, adds nothing twice.
//   - No seq: the triggers number the titles at their pack's bar (packs.min_popularity), so only those are played. No
//     daily_date: the scheduled job picks Dailies. The id '<pack>-<item number>' is permanent and the same on every run.
// wrangler applies a file and can't bind parameters, so values are written as SQL literals (Drizzle's, `statement`),
// from a batch already parsed (readBatch): popularity is a whole number there.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { chunk, initials, phraseKey } from "@initle/core";
import { type SQL, type SQLiteColumn, SQLiteSyncDialect, getTableName, puzzles, sql } from "@initle/db";
import type { Puzzle, Refresh } from "./batch";
import { readBatch } from "./batch-files";
import { applySql, readBars, type Database } from "./d1";
import { findPuzzleProblems } from "./puzzle";
import { describeFound, recheck } from "./review";
import { sourceItemNumber } from "./source";

/** INSERTs per file: a big import goes in several files, applied in order (each re-runnable). */
export const PART_SIZE = 10_000;

/** A file of the publish, and the SQL it holds. */
type PublishFile = { path: string; sql: string };

/** `target`: the database to apply it to, after confirmation; null writes the files only. */
export async function publishStep(dir: string, { db, target }: { db: Database; target: Database | null }): Promise<void> {
  const batch = await readBatch(dir);
  const toInsert = await withoutPuzzlesInD1(batch.puzzles, db);
  assertBarsSet(toInsert, await readBars(db));
  const files = planPublishFiles(dir, batch.name, toInsert, batch.refresh);
  await writePublishFiles(files);
  console.log(`Wrote ${files.map((f) => f.path).join(", ")}: ${toInsert.length} INSERTs, ${batch.refresh.length} popularity updates.`);
  if (!target) {
    console.log("Nothing applied. To publish: run again with --remote (asks to confirm), or apply the files yourself, in order.");
    return;
  }
  if (!(await confirmed(`publish ${toInsert.length}`, `Apply ${toInsert.length} puzzles to the ${target.toUpperCase()} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  applyPublishFiles(files, target);
}

async function withoutPuzzlesInD1(puzzles: readonly Puzzle[], db: Database): Promise<Puzzle[]> {
  const found = await recheck(puzzles, db);
  if (found.size) console.log(`Skipped, already in D1: ${describeFound(found)}.`);
  return puzzles.filter((p) => !found.has(p.source));
}

function assertBarsSet(puzzles: readonly Puzzle[], bars: ReadonlyMap<string, number>): void {
  const problems = barProblems(puzzles, bars);
  if (problems.length) throw new Error(problems.join("\n"));
}

/** The files to write, in the order to apply them: the popularity updates go in the first. */
export function planPublishFiles(dir: string, batchName: string, puzzles: readonly Puzzle[], refresh: readonly Refresh[]): PublishFile[] {
  const parts = puzzles.length ? chunk(puzzles, PART_SIZE) : [[]];
  if (parts.length === 1) return [{ path: join(dir, "publish.sql"), sql: publishSql(puzzles, `Batch ${batchName}`, refresh) }];
  return parts.map((part, n) => ({
    path: join(dir, `publish-${n + 1}.sql`),
    sql: publishSql(part, `Batch ${batchName}, part ${n + 1} of ${parts.length}`, n === 0 ? refresh : []),
  }));
}

async function writePublishFiles(files: readonly PublishFile[]): Promise<void> {
  for (const file of files) await writeFile(file.path, file.sql);
}

function applyPublishFiles(files: readonly PublishFile[], target: Database): void {
  for (const file of files) {
    applySql(file.path, target);
    console.log(`Applied ${file.path}.`);
  }
}

async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}

/**
 * Packs the batch can't go into: one with no bar (0) would make every title imported playable, hundreds of thousands
 * of them; one D1 doesn't have would fail the foreign key.
 */
export function barProblems(puzzles: readonly Puzzle[], bars: ReadonlyMap<string, number>): string[] {
  return [...new Set(puzzles.map((p) => p.pack))].flatMap((pack) => {
    const bar = bars.get(pack);
    if (bar === undefined) return [`Pack "${pack}" isn't in D1.`];
    if (bar <= 0) return [`Pack "${pack}" has no bar (packs.min_popularity is 0): every title imported would be played. Set it first: UPDATE packs SET min_popularity = <sitelinks> WHERE id = '${pack}'`];
    return [];
  });
}

/** The INSERTs, in batch order, then the popularity updates. Throws if the puzzles have problems. */
export function publishSql(puzzles: readonly Puzzle[], title: string, refresh: readonly Refresh[] = []): string {
  const problems = batchProblems(puzzles);
  if (problems.length) throw new Error(`The batch can't be published:\n${problems.join("\n")}`);
  return [
    `-- ${title}: ${puzzles.length} puzzles from Wikidata (CC0), generated by tools/import publish (#104, #144).`,
    "-- Guarded INSERTs (skipped if D1 has the source): seq and daily_date left to the triggers and the job.",
    ...puzzles.map(insert),
    ...(refresh.length ? [`-- The popularity of ${refresh.length} puzzles D1 has.`, ...refresh.map(update)] : []),
  ].join("\n") + "\n";
}

/** The puzzle's permanent id: its pack and its Wikidata item number. */
export const idOf = (p: Puzzle) => `${p.pack}-${sourceItemNumber(p.source)}`;

const dialect = new SQLiteSyncDialect();
/** One statement of the file, its values written in as SQL literals. */
const statement = (query: SQL) => `${dialect.sqlToQuery(query.inlineParams()).sql};`;
/** Names as the file writes them: bare, as the migrations do. */
const PUZZLES = sql.raw(getTableName(puzzles));
const name = (column: SQLiteColumn) => sql.raw(column.name);
const INSERTED_COLUMNS = [puzzles.id, puzzles.pack_id, puzzles.answer, puzzles.hint, puzzles.aliases, puzzles.about, puzzles.source, puzzles.popularity, puzzles.initials];

/** The guarded INSERT: skipped when D1 has the source (an INSERT … SELECT … WHERE NOT EXISTS, in `sql`). */
function insert(p: Puzzle): string {
  const about = p.about === null ? sql.raw("NULL") : p.about;
  const values = [idOf(p), p.pack, p.answer, p.hint, JSON.stringify(p.aliases), about, p.source, p.sitelinks, initials(p.answer)].map((value) => sql`${value}`);
  const isNew = sql`NOT EXISTS (SELECT 1 FROM ${PUZZLES} WHERE ${name(puzzles.source)} = ${p.source})`;
  return statement(sql`INSERT INTO ${PUZZLES} (${sql.join(INSERTED_COLUMNS.map(name), sql`, `)}) SELECT ${sql.join(values, sql`, `)} WHERE ${isNew}`);
}

const update = (r: Refresh) =>
  statement(sql`UPDATE ${PUZZLES} SET ${name(puzzles.popularity)} = ${r.sitelinks} WHERE ${name(puzzles.id)} = ${r.id} AND ${name(puzzles.popularity)} <> ${r.sitelinks}`);

/** Every reason the puzzles can't be published (none: they can). Checks again what the owner may have edited by hand. */
export function batchProblems(puzzles: readonly Puzzle[]): string[] {
  const problems: string[] = [];
  const sources = new Set<string>();
  const answers = new Set<string>();
  for (const p of puzzles) {
    const whats = findPuzzleProblems(p);
    const answerKey = `${p.pack}:${phraseKey(p.answer)}`;
    if (sources.has(p.source)) whats.push("source twice in the batch");
    if (answers.has(answerKey)) whats.push("answer twice in its pack");
    sources.add(p.source);
    answers.add(answerKey);
    problems.push(...whats.map((what) => `${p.source} "${p.answer}": ${what}`));
  }
  return problems;
}

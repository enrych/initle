// Publish: a names batch applied to D1, its SQL files in order, after a typed confirmation. Every file is idempotent,
// so a run stopped partway (a lost connection, a daily limit) is started again from the first file. Names D1 has that
// the batch hasn't (an article deleted, a class no longer allowed) are deleted last.
import { createReadStream } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createInterface as createPrompt } from "node:readline/promises";
import { createGunzip } from "node:zlib";
import { asc, gt, names, QueryBuilder, sql } from "@initle/db";
import { applySql, type Database, readRows } from "../d1";
import { columnName, statement, tableName } from "../sql-literals";
import { type BuiltName, NAMES_FILE } from "./build";

// Under D1's 50 MB result: ids only.
const IDS_PER_READ = 500_000;
const IDS_PER_DELETE = 5_000;
const REMOVE_FILE = "remove.sql";

export async function publishStep(dir: string, { db, target }: { db: Database; target: Database | null }): Promise<void> {
  const files = (await readdir(dir)).filter((file) => /^names-\d+\.sql$/.test(file)).sort();
  const stale = await staleNames(dir, db);
  await writeFile(join(dir, REMOVE_FILE), removeSql(stale));
  console.log(`${files.length} files to apply, then ${REMOVE_FILE}: ${stale.length} names D1 has that this batch hasn't.`);
  if (!target) {
    console.log("Nothing applied. To publish: run again with --remote (asks to confirm), or apply the files yourself, in order.");
    return;
  }
  if (!(await confirmed(`publish ${files.length}`, `Apply ${files.length} files and ${REMOVE_FILE} to the ${target.toUpperCase()} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  for (const file of [...files, REMOVE_FILE]) {
    applySql(join(dir, file), target);
    console.log(`Applied ${file}.`);
  }
}

/** The Wikidata items D1 has a name for that the batch hasn't. */
async function staleNames(dir: string, db: Database): Promise<number[]> {
  const batch = new Set<number>();
  for await (const line of createInterface({ input: createReadStream(join(dir, NAMES_FILE)).pipe(createGunzip()), crlfDelay: Infinity }))
    batch.add((JSON.parse(line) as BuiltName).wikidataId);
  const stale: number[] = [];
  for (let after = 0; ; ) {
    const rows = await readRows<{ id: number; wikidata_id: number }>(
      new QueryBuilder().select({ id: names.id, wikidata_id: names.wikidata_id }).from(names).where(gt(names.id, after)).orderBy(asc(names.id)).limit(IDS_PER_READ),
      db,
    );
    for (const row of rows) if (!batch.has(row.wikidata_id)) stale.push(row.wikidata_id);
    if (rows.length < IDS_PER_READ) return stale;
    after = rows.at(-1)!.id;
  }
}

function removeSql(stale: readonly number[]): string {
  const statements = [];
  for (let i = 0; i < stale.length; i += IDS_PER_DELETE)
    statements.push(statement(sql`DELETE FROM ${tableName(names)} WHERE ${columnName(names.wikidata_id)} IN (${sql.raw(stale.slice(i, i + IDS_PER_DELETE).join(", "))})`));
  return ["-- Names no longer in the index; their spellings go with them (ON DELETE CASCADE).", ...statements].join("\n") + "\n";
}

async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createPrompt({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}

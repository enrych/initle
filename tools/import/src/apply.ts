// SQL statements written to files and applied to D1 in order, only after a typed confirmation. wrangler applies one
// file per call, so a big import goes in several. Every statement must be safe to run again: a run stopped partway
// (say at the D1 Free plan's 100k rows written a day) is then simply started again.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { chunk } from "@initle/core";
import { applySql, type Database } from "./d1";

/** A file of the import, and the SQL it holds. */
export type SqlFile = { path: string; sql: string };

/** `statements` in files of at most `perFile`, in the order to apply them: `<name>.sql`, or `<name>-1.sql`, `<name>-2.sql`, … */
export function planSqlFiles(dir: string, name: string, statements: readonly string[], perFile: number): SqlFile[] {
  const parts = statements.length ? chunk(statements, perFile) : [[]];
  const fileOf = (fileName: string, part: readonly string[]): SqlFile => ({ path: join(dir, `${fileName}.sql`), sql: part.map((statement) => `${statement}\n`).join("") });
  if (parts.length === 1) return [fileOf(name, parts[0]!)];
  return parts.map((part, n) => fileOf(`${name}-${n + 1}`, part));
}

export async function writeSqlFiles(files: readonly SqlFile[]): Promise<void> {
  for (const file of files) await writeFile(file.path, file.sql);
}

export function applySqlFiles(files: readonly SqlFile[], target: Database): void {
  for (const file of files) {
    applySql(file.path, target);
    console.log(`Applied ${file.path}.`);
  }
}

/** Whether the owner typed `word` when asked `question`. */
export async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}

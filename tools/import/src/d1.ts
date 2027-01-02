// D1 through wrangler in apps/server (its wrangler.jsonc names the database). Reads are SELECTs only, built with
// Drizzle (@initle/db). Writes happen only after a typed confirmation: `applySql` applies a file through D1's import
// path, which locks production while it runs (the names publish, off-peak); `applyStatements` applies a few statements
// as one transaction without the lock.
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SQL } from "@initle/db";
import { runBatch } from "./d1-query-api";
import { pause } from "./pause";
import { literalSql } from "./sql-literals";

const SERVER_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server");
const WRANGLER = join(SERVER_DIR, "node_modules", ".bin", "wrangler");
const READ_ATTEMPTS = 3;
const READ_RETRY_PAUSE_MS = 2_000;
const ERROR_TEXT_SHOWN = 500;
// A read comes back in one answer: publish reads entities' ids 500,000 rows at a time.
const READ_BUFFER_BYTES = 1 << 30;

/**
 * Which database: "remote" is production, "local" a dev database, wrangler's own in apps/server unless `persistTo`
 * names another checkout's state directory (its `apps/server/.wrangler/state`).
 */
export type Database = { where: "remote" } | { where: "local"; persistTo: string | null };

export const PRODUCTION: Database = { where: "remote" };
export const DEV_DATABASE: Database = { where: "local", persistTo: null };

/** The database a command's --local and --persist-to flags name: production without --local. */
export const databaseOf = (flags: { local?: boolean; "persist-to"?: string }): Database =>
  flags.local ? { where: "local", persistTo: flags["persist-to"] ? resolve(flags["persist-to"]) : null } : PRODUCTION;

/** The database as people read it: "REMOTE", "LOCAL", or "LOCAL (<state directory>)". */
export const nameOf = (db: Database) => (db.where === "remote" ? "REMOTE" : db.persistTo ? `LOCAL (${db.persistTo})` : "LOCAL");

/** Say which database is read before reading it: REMOTE is production. */
export function announceReads(db: Database): void {
  console.log(db.where === "remote" ? "Reading REMOTE D1 (production), read-only: SELECTs only." : `Reading ${nameOf(db)} D1 (a dev database), read-only.`);
}

/** Apply a SQL file through D1's import path: on production it locks the database until the file is applied. */
export function applySql(file: string, db: Database): void {
  execFileSync(WRANGLER, ["d1", "execute", "DB", ...wranglerTarget(db), "--file", file], { cwd: SERVER_DIR, stdio: "inherit" });
}

/**
 * Apply statements all or none. Production gets them as one batch through the query API, which doesn't lock it; a dev
 * database has no players to lock out, so wrangler applies them there as a file.
 */
export async function applyStatements(statements: string[], db: Database): Promise<void> {
  if (db.where === "remote") return runBatch(statements);
  const file = join(await mkdtemp(join(tmpdir(), "initle-d1-")), "statements.sql");
  await writeFile(file, statements.join("\n") + "\n");
  applySql(file, db);
}

/** The rows of one SELECT built with Drizzle, its values written in (wrangler can't bind them). */
export async function readRows<T>(query: { getSQL(): SQL }, db: Database): Promise<T[]> {
  return (await select(literalSql(query.getSQL()), db)) as T[];
}

/** Run one SELECT and return its rows, retrying failures that may pass, after a pause that grows. */
async function select(sql: string, db: Database): Promise<Record<string, unknown>[]> {
  if (!/^\s*SELECT\b/i.test(sql) || sql.includes(";")) throw new Error("select() runs a single SELECT only.");
  for (let attempt = 1; ; attempt++) {
    try {
      const out = JSON.parse(wrangler(["d1", "execute", "DB", ...wranglerTarget(db), "--json", "--command", sql])) as unknown;
      if (!Array.isArray(out)) throw new Error(JSON.stringify(out));
      return (out as { results: Record<string, unknown>[] }[]).flatMap((result) => result.results);
    } catch (e) {
      const text = String((e as { stdout?: string }).stdout ?? e);
      if (attempt >= READ_ATTEMPTS || /no such column/.test(text)) throw new Error(`D1 read failed: ${text.slice(0, ERROR_TEXT_SHOWN)}`);
      await pause(READ_RETRY_PAUSE_MS * attempt);
    }
  }
}

const wranglerTarget = (db: Database) => (db.where === "remote" ? ["--remote"] : ["--local", ...(db.persistTo ? ["--persist-to", db.persistTo] : [])]);

function wrangler(args: string[]): string {
  return execFileSync(WRANGLER, args, { cwd: SERVER_DIR, encoding: "utf8", maxBuffer: READ_BUFFER_BYTES, stdio: ["ignore", "pipe", "pipe"] });
}

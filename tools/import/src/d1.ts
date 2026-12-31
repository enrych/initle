// D1 through wrangler in apps/server (its wrangler.jsonc names the database). Reads are SELECTs only, built with
// Drizzle (@initle/db); the one write is `applySql`, which publish calls only after --remote (or --local) and a typed
// confirmation.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseJson } from "@initle/core";
import { packs, puzzles, type SQL } from "@initle/db";
import { type ProxyDatabase, proxyDatabase } from "@initle/db/proxy";
import { pause } from "./pause";
import { literalSql } from "./sql-literals";

const SERVER_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server");
const WRANGLER = join(SERVER_DIR, "node_modules", ".bin", "wrangler");
const READ_ATTEMPTS = 3;
const READ_RETRY_PAUSE_MS = 2_000;
const ERROR_TEXT_SHOWN = 500;
// Every puzzle of every pack comes back in one answer: hundreds of thousands of rows since the full import.
const READ_BUFFER_BYTES = 1 << 30;

/**
 * Which database: "remote" is production, "local" a dev database, wrangler's own in apps/server unless `persistTo`
 * names another checkout's state directory (its `apps/server/.wrangler/state`).
 */
export type Database = { where: "remote" } | { where: "local"; persistTo: string | null };

export const PRODUCTION: Database = { where: "remote" };
export const DEV_DATABASE: Database = { where: "local", persistTo: null };

/** The database as people read it: "REMOTE", "LOCAL", or "LOCAL (<state directory>)". */
export const nameOf = (db: Database) => (db.where === "remote" ? "REMOTE" : db.persistTo ? `LOCAL (${db.persistTo})` : "LOCAL");

export type PuzzleInD1 = { pack: string; id: string; answer: string; hint: string; aliases: string[]; source: string | null; imdbId: string | null };

type PuzzleRow = { pack_id: string; id: string; answer: string; hint: string; aliases: string; source: string | null; imdb_id: string | null };

/** Say which database is read before reading it: REMOTE is production. */
export function announceReads(db: Database): void {
  console.log(db.where === "remote" ? "Reading REMOTE D1 (production), read-only: SELECTs only." : `Reading ${nameOf(db)} D1 (a dev database), read-only.`);
}

/**
 * Every puzzle D1 has, in every pack. One read with no values in it: wrangler's --command can't bind parameters, and
 * a source is unique across all packs, so an import needs every pack's sources anyway.
 */
export async function readPuzzles(db: Database): Promise<PuzzleInD1[]> {
  const rows = await readsOf(db)
    .select({ pack_id: puzzles.pack_id, id: puzzles.id, answer: puzzles.answer, hint: puzzles.hint, aliases: puzzles.aliases, source: puzzles.source, imdb_id: puzzles.imdb_id })
    .from(puzzles);
  return toPuzzlesInD1(rows);
}

export function toPuzzlesInD1(rows: readonly PuzzleRow[]): PuzzleInD1[] {
  return rows.map((row) => ({ pack: row.pack_id, id: row.id, answer: row.answer, hint: row.hint, aliases: parseAliases(row), source: row.source, imdbId: row.imdb_id }));
}

function parseAliases(row: PuzzleRow): string[] {
  const aliases = parseJson(row.aliases);
  if (!Array.isArray(aliases) || !aliases.every((alias) => typeof alias === "string")) throw new Error(`D1 puzzle ${row.id}: aliases aren't a JSON list of text.`);
  return aliases;
}

/** Each pack's bar (packs.min_popularity): only titles at it are played. */
export async function readBars(db: Database): Promise<Map<string, number>> {
  const rows = await readsOf(db).select({ id: packs.id, min_popularity: packs.min_popularity }).from(packs);
  return new Map(rows.map((row) => [row.id, row.min_popularity]));
}

/** Apply a SQL file. Only publish calls this, after a typed confirmation. */
export function applySql(file: string, db: Database): void {
  execFileSync(WRANGLER, ["d1", "execute", "DB", ...wranglerTarget(db), "--file", file], { cwd: SERVER_DIR, stdio: "inherit" });
}

/** The rows of one SELECT built with Drizzle, its values written in (wrangler can't bind them). */
export async function readRows<T>(query: { getSQL(): SQL }, db: Database): Promise<T[]> {
  return (await select(literalSql(query.getSQL()), db)) as T[];
}

/** Drizzle on `db`, each query run as one wrangler SELECT. Its rows go back in column order, as Drizzle reads them. */
function readsOf(db: Database): ProxyDatabase {
  return proxyDatabase(async (sql, params) => {
    if (params.length > 0) throw new Error("wrangler's --command can't bind parameters: read without values in the query.");
    return { rows: (await select(sql, db)).map((row) => Object.values(row)) };
  });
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

// D1 through wrangler in apps/server (its wrangler.jsonc names the database). Reads are SELECTs only; the one write
// is `applySql`, which publish calls only after --remote (or --local) and a typed confirmation.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseJson } from "@initle/core";

const SERVER_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server");
const WRANGLER = join(SERVER_DIR, "node_modules", ".bin", "wrangler");
const READ_ATTEMPTS = 3;
const ERROR_TEXT_SHOWN = 500;
// Every puzzle of every pack comes back in one answer: hundreds of thousands of rows since the full import.
const READ_BUFFER_BYTES = 1 << 30;

/** Which database: "remote" is production, "local" the dev database. */
export type Database = "remote" | "local";

export type PuzzleInD1 = { pack: string; id: string; answer: string; aliases: string[]; source: string | null };

type PuzzleRow = { pack_id: string; id: string; answer: string; aliases: string; source: string | null };

/** Say which database is read before reading it: REMOTE is production. */
export function announceReads(db: Database): void {
  console.log(db === "remote" ? "Reading REMOTE D1 (production), read-only: SELECTs only." : "Reading LOCAL D1 (dev database), read-only.");
}

/**
 * Every puzzle D1 has, in every pack. One read with no values in it: wrangler's --command can't bind parameters, and
 * a source is unique across all packs, so an import needs every pack's sources anyway.
 */
export async function readPuzzles(db: Database): Promise<PuzzleInD1[]> {
  return toPuzzlesInD1(await select<PuzzleRow>("SELECT pack_id, id, answer, aliases, source FROM puzzles", db));
}

export function toPuzzlesInD1(rows: readonly PuzzleRow[]): PuzzleInD1[] {
  return rows.map((row) => ({ pack: row.pack_id, id: row.id, answer: row.answer, aliases: parseAliases(row), source: row.source }));
}

function parseAliases(row: PuzzleRow): string[] {
  return (parseJson(row.aliases) as string[] | undefined) ?? [];
}

/** Each pack's bar (packs.min_popularity): only titles at it are played. */
export async function readBars(db: Database): Promise<Map<string, number>> {
  const rows = await select<{ id: string; min_popularity: number }>("SELECT id, min_popularity FROM packs", db);
  return new Map(rows.map((row) => [row.id, row.min_popularity]));
}

/** Apply a SQL file. Only publish calls this, after a typed confirmation. */
export function applySql(file: string, db: Database): void {
  execFileSync(WRANGLER, ["d1", "execute", "DB", `--${db}`, "--file", file], { cwd: SERVER_DIR, stdio: "inherit" });
}

/** Run one SELECT and return its rows, retrying failures that may pass. */
async function select<T>(sql: string, db: Database): Promise<T[]> {
  if (!/^\s*SELECT\b/i.test(sql) || sql.includes(";")) throw new Error("select() runs a single SELECT only.");
  for (let attempt = 1; ; attempt++) {
    try {
      const out = JSON.parse(wrangler(["d1", "execute", "DB", `--${db}`, "--json", "--command", sql])) as unknown;
      if (!Array.isArray(out)) throw new Error(JSON.stringify(out));
      return (out as { results: T[] }[]).flatMap((result) => result.results);
    } catch (e) {
      const text = String((e as { stdout?: string }).stdout ?? e);
      if (attempt >= READ_ATTEMPTS || /no such column/.test(text)) throw new Error(`D1 read failed: ${text.slice(0, ERROR_TEXT_SHOWN)}`);
    }
  }
}

function wrangler(args: string[]): string {
  return execFileSync(WRANGLER, args, { cwd: SERVER_DIR, encoding: "utf8", maxBuffer: READ_BUFFER_BYTES, stdio: ["ignore", "pipe", "pipe"] });
}

// D1 through wrangler in apps/server (its wrangler.jsonc names the database). Reads are SELECTs only; the one write
// is `applySql`, which publish calls only after --remote (or --local) and a typed confirmation.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseJson } from "@initle/core";
import { isPackId } from "./packs";

const SERVER_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server");
const WRANGLER = join(SERVER_DIR, "node_modules", ".bin", "wrangler");
const READ_ATTEMPTS = 3;

/** Which database: "remote" is production, "local" the dev database. */
export type Database = "remote" | "local";

/** A puzzle D1 already has. */
export type Existing = { id: string; answer: string; aliases: string[]; source: string | null };

/** Say which database is read before reading it: REMOTE is production. */
export function announceReads(db: Database): void {
  console.log(db === "remote" ? "Reading REMOTE D1 (production), read-only: SELECTs only." : "Reading LOCAL D1 (dev database), read-only.");
}

/** A pack's puzzles as D1 has them now. Works before migration 0018 (no source column) too. */
export function readExisting(pack: string, db: Database): Existing[] {
  if (!isPackId(pack)) throw new Error(`Bad pack id "${pack}".`);
  type Row = { id: string; answer: string; aliases: string; source?: string | null };
  let rows: Row[];
  try {
    rows = select<Row>(`SELECT id, answer, aliases, source FROM puzzles WHERE pack_id = '${pack}'`, db);
  } catch (e) {
    if (!/no such column/.test(String(e))) throw e;
    rows = select<Row>(`SELECT id, answer, aliases FROM puzzles WHERE pack_id = '${pack}'`, db);
  }
  return rows.map((row) => ({ id: row.id, answer: row.answer, aliases: (parseJson(row.aliases) as string[] | undefined) ?? [], source: row.source ?? null }));
}

/**
 * Every source D1 has, in any pack → the puzzle that has it. A source is unique across all packs (puzzles_source), so
 * an item another pack has can't be added again.
 */
export function readSources(db: Database): Map<string, string> {
  const rows = select<{ id: string; source: string }>("SELECT id, source FROM puzzles WHERE source IS NOT NULL", db);
  return new Map(rows.map((row) => [row.source, row.id]));
}

/** Each pack's bar (packs.min_popularity, migration 0020): only titles at it are played. */
export function readBars(db: Database): Map<string, number> {
  try {
    return new Map(select<{ id: string; min_popularity: number }>("SELECT id, min_popularity FROM packs", db).map((row) => [row.id, row.min_popularity]));
  } catch (e) {
    if (/no such column/.test(String(e))) throw new Error("D1 has no packs.min_popularity yet: deploy migration 0020 first.");
    throw e;
  }
}

/** Apply a SQL file. Only publish calls this, after a typed confirmation. */
export function applySql(file: string, db: Database): void {
  execFileSync(WRANGLER, ["d1", "execute", "DB", `--${db}`, "--file", file], { cwd: SERVER_DIR, stdio: "inherit" });
}

/** Run one SELECT and return its rows, retrying failures that may pass. */
function select<T>(sql: string, db: Database): T[] {
  if (!/^\s*SELECT\b/i.test(sql) || sql.includes(";")) throw new Error("select() runs a single SELECT only.");
  for (let attempt = 1; ; attempt++) {
    try {
      const out = JSON.parse(wrangler(["d1", "execute", "DB", `--${db}`, "--json", "--command", sql])) as unknown;
      if (!Array.isArray(out)) throw new Error(JSON.stringify(out));
      return (out as { results: T[] }[]).flatMap((result) => result.results);
    } catch (e) {
      const text = String((e as { stdout?: string }).stdout ?? e);
      if (attempt >= READ_ATTEMPTS || /no such column/.test(text)) throw new Error(`D1 read failed: ${text.slice(0, 500)}`);
    }
  }
}

function wrangler(args: string[]): string {
  return execFileSync(WRANGLER, args, { cwd: SERVER_DIR, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
}

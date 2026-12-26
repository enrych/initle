// D1 through wrangler in apps/server (its wrangler.jsonc names the database). Reads are SELECTs only, built with
// Drizzle (@initle/db); the one write is `applySql`, which an import calls only after --remote (or --local) and a
// typed confirmation.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type ProxyDatabase, proxyDatabase } from "@initle/db/proxy";
import { pause } from "./pause";

const SERVER_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server");
const WRANGLER = join(SERVER_DIR, "node_modules", ".bin", "wrangler");
const READ_ATTEMPTS = 3;
const READ_RETRY_PAUSE_MS = 2_000;
const ERROR_TEXT_SHOWN = 500;
// A whole table can come back in one answer: hundreds of thousands of rows.
const READ_BUFFER_BYTES = 1 << 30;

/** Which database: "remote" is production, "local" the dev database. */
export type Database = "remote" | "local";

/** Say which database is read before reading it: REMOTE is production. */
export function announceReads(db: Database): void {
  console.log(db === "remote" ? "Reading REMOTE D1 (production), read-only: SELECTs only." : "Reading LOCAL D1 (dev database), read-only.");
}

/** Apply a SQL file. Only called after a typed confirmation (apply.ts). */
export function applySql(file: string, db: Database): void {
  execFileSync(WRANGLER, ["d1", "execute", "DB", `--${db}`, "--file", file], { cwd: SERVER_DIR, stdio: "inherit" });
}

/**
 * Drizzle on `db`, each query run as one wrangler SELECT. Its rows go back in column order, as Drizzle reads them.
 * wrangler's --command can't bind parameters: read without values in the query.
 */
export function readsOf(db: Database): ProxyDatabase {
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
      const out = JSON.parse(wrangler(["d1", "execute", "DB", `--${db}`, "--json", "--command", sql])) as unknown;
      if (!Array.isArray(out)) throw new Error(JSON.stringify(out));
      return (out as { results: Record<string, unknown>[] }[]).flatMap((result) => result.results);
    } catch (e) {
      const text = String((e as { stdout?: string }).stdout ?? e);
      if (attempt >= READ_ATTEMPTS || /no such column/.test(text)) throw new Error(`D1 read failed: ${text.slice(0, ERROR_TEXT_SHOWN)}`);
      await pause(READ_RETRY_PAUSE_MS * attempt);
    }
  }
}

function wrangler(args: string[]): string {
  return execFileSync(WRANGLER, args, { cwd: SERVER_DIR, encoding: "utf8", maxBuffer: READ_BUFFER_BYTES, stdio: ["ignore", "pipe", "pipe"] });
}

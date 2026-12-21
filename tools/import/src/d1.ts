// D1 access for the importer, through wrangler in apps/server (its wrangler.jsonc names the database). Reads are
// SELECTs only; the one write is `apply`, which publish calls only after --remote and a typed confirmation.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { parseJson } from "@initle/core";
import type { Existing } from "./pipeline";

const SERVER = join(import.meta.dirname, "..", "..", "..", "apps", "server");
const WRANGLER = join(SERVER, "node_modules", ".bin", "wrangler");

export type Where = "remote" | "local";

function wrangler(args: string[]): string {
  return execFileSync(WRANGLER, args, { cwd: SERVER, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
}

/** Run one SELECT (read-only) and return its rows. Retries transient failures. */
export function select<T>(sql: string, where: Where): T[] {
  if (!/^\s*SELECT\b/i.test(sql) || sql.includes(";")) throw new Error("select() runs a single SELECT only");
  for (let attempt = 1; ; attempt++) {
    try {
      const out = JSON.parse(wrangler(["d1", "execute", "DB", `--${where}`, "--json", "--command", sql])) as unknown;
      if (!Array.isArray(out)) throw new Error(JSON.stringify(out));
      return (out as { results: T[] }[]).flatMap((r) => r.results);
    } catch (e) {
      const text = String((e as { stdout?: string }).stdout ?? e);
      if (attempt >= 3 || /no such column/.test(text)) throw new Error(`D1 read failed: ${text.slice(0, 500)}`);
    }
  }
}

/** A pack's puzzles as D1 has them now. Works before migration 0018 (no source column) too. */
export function readExisting(pack: string, where: Where): Existing[] {
  if (!/^[a-z]{2,16}$/.test(pack)) throw new Error(`bad pack id "${pack}"`);
  type Row = { id: string; answer: string; aliases: string; source?: string | null };
  let rows: Row[];
  try {
    rows = select<Row>(`SELECT id, answer, aliases, source FROM puzzles WHERE pack_id = '${pack}'`, where);
  } catch (e) {
    if (!/no such column/.test(String(e))) throw e;
    rows = select<Row>(`SELECT id, answer, aliases FROM puzzles WHERE pack_id = '${pack}'`, where);
  }
  return rows.map((r) => {
    const aliases = parseJson(r.aliases);
    return { id: r.id, answer: r.answer, aliases: aliases === undefined ? [] : (aliases as string[]), source: r.source ?? null };
  });
}

/** Apply a SQL file to D1. Only publish calls this, after --remote/--local and a typed confirmation. */
export function apply(file: string, where: Where): void {
  execFileSync(WRANGLER, ["d1", "execute", "DB", `--${where}`, "--file", file], { cwd: SERVER, stdio: "inherit" });
}

// Reads of the test Workers' D1. A running Worker's database is read through the Worker itself: wrangler dev's local
// explorer API (/cdn-cgi/local/explorer, on by default; it mirrors Cloudflare's D1 REST API). Never open a running
// Worker's SQLite file from a second process (`wrangler d1 execute --local`): that process writes to it too, and it or
// the Worker's own query fails with SQLITE_BUSY whenever the other wrote in between (#218). Only the seeded copy, which
// no Worker opens, is read through wrangler.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SEEDED_STATE_DIR, type WorkerName, workerUrl } from "./workers";

const run = promisify(execFile);

/** The Worker's D1 binding, as wrangler.jsonc names it. */
const DATABASE_BINDING = "DB";

type ExplorerResponse<Result> = { success: boolean; errors: { message: string }[]; result: Result };
type Database = { name: string; uuid: string };
type RawResult = { results: { columns: string[]; rows: unknown[][] } };

/** The rows `sql` returns on `worker`'s database as it is now, `params` bound to its `?` placeholders. */
export async function queryDatabase(worker: WorkerName, sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const databaseId = await findDatabaseId(worker);
  const [{ results }] = await callExplorer<RawResult[]>(worker, `/d1/database/${databaseId}/raw`, { method: "POST", body: JSON.stringify({ sql, params }) });
  return results.rows.map((row) => Object.fromEntries(results.columns.map((column, index) => [column, row[index]])));
}

/**
 * A read of the database as every Worker starts with it: the names seed and the playable initials built from it.
 * `wrangler d1 execute` takes no bound parameters, so values in `sql` must be ones the test made.
 */
export async function querySeededDatabase(sql: string): Promise<Record<string, unknown>[]> {
  // Asynchronous on purpose: wrangler takes seconds, and blocking the test process that long freezes its stubs and
  // leaves fetch a pooled socket the Worker has already closed ("other side closed").
  const { stdout } = await run("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local", "--persist-to", `../../${SEEDED_STATE_DIR}`, "--json", "--command", sql], {
    cwd: "apps/server",
    encoding: "utf8",
  });
  return JSON.parse(stdout)[0].results;
}

async function findDatabaseId(worker: WorkerName) {
  const databases = await callExplorer<Database[]>(worker, "/d1/database");
  const database = databases.find((candidate) => candidate.name === DATABASE_BINDING);
  if (!database) throw new Error(`${worker} Worker has no ${DATABASE_BINDING} database`);
  return database.uuid;
}

async function callExplorer<Result>(worker: WorkerName, path: string, init: RequestInit = {}): Promise<Result> {
  const response = await fetch(`${workerUrl(worker)}/cdn-cgi/local/explorer/api${path}`, { ...init, headers: { "content-type": "application/json" } });
  const body = (await response.json()) as ExplorerResponse<Result>;
  if (!body.success) throw new Error(`${worker} Worker's D1 explorer ${path}: ${body.errors.map((error) => error.message).join("; ")}`);
  return body.result;
}

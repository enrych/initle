// Reads of a test Worker's D1, through the running Worker itself: wrangler dev's local explorer API
// (/cdn-cgi/local/explorer, on by default; it mirrors Cloudflare's D1 REST API). Never open a D1 file from a second
// process once the suites run (`wrangler d1 execute --local`): that process writes to it too, and it, another such
// process or the Worker's own query fails with SQLITE_BUSY whenever another wrote in between (#218).
import { type WorkerName, workerUrl } from "./workers";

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

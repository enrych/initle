// Reads of the test Workers' local D1 files, through wrangler. `wrangler d1 execute` takes no bound parameters, so
// values in `sql` must be ones the test made.
//
// A read of a running Worker's file is not free: now and then it fails, and now and then it makes a query of the
// Worker's own fail instead (SQLITE_BUSY, a 500). So those reads stay few and small, and only for what a test wrote
// through the Worker; what the seed holds is read from the copy no Worker opens (querySeededDatabase).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SEEDED_STATE_DIR, type WorkerName, workerDir } from "./workers";

const run = promisify(execFile);

/** What wrangler answers when its read met the running Worker's: the read never ran, and the next one does. */
const WORKER_HOLDS_DATABASE = "Failed to get session commit token";
const READ_ATTEMPTS = 3;

/** A read of `worker`'s database as it is now. Never a write: no other process may write a Worker's D1 once it runs. */
export const queryDatabase = (worker: WorkerName, sql: string) => readDatabase(`${workerDir(worker)}/state`, sql);

/** A read of the database as every Worker starts with it: the names seed and the playable initials built from it. */
export const querySeededDatabase = (sql: string) => readDatabase(SEEDED_STATE_DIR, sql);

// Asynchronous on purpose: wrangler takes seconds, and blocking the test process that long freezes its stubs and
// leaves fetch a pooled socket the Worker has already closed ("other side closed").
async function readDatabase(stateDir: string, sql: string): Promise<Record<string, unknown>[]> {
  const args = ["d1", "execute", "DB", "--local", "--persist-to", `../../${stateDir}`, "--json", "--command", sql];
  for (let attempt = 1; ; attempt++) {
    const read = await runWrangler(args);
    if (read.ok) return JSON.parse(read.output)[0].results;
    if (attempt === READ_ATTEMPTS || !read.output.includes(WORKER_HOLDS_DATABASE)) throw new Error(`wrangler ${args.join(" ")} failed:\n${read.output}`);
  }
}

/** wrangler's output, and whether it succeeded. It reports a failed query on stdout, so that is the output of a failure too. */
async function runWrangler(args: string[]): Promise<{ ok: boolean; output: string }> {
  try {
    return { ok: true, output: (await run("pnpm", ["exec", "wrangler", ...args], { cwd: "apps/server", encoding: "utf8" })).stdout };
  } catch (e) {
    const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string };
    return { ok: false, output: `${stdout}${stderr}` };
  }
}

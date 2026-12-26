// Reads of a test Worker's local D1, through wrangler. Reads only: no other process may write a Worker's D1 once it
// runs. `wrangler d1 execute` takes no bound parameters, so values in `sql` must be ones the test made.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type WorkerName, workerDir } from "./workers";

const run = promisify(execFile);

/**
 * What wrangler answers now and then when it reads a D1 file that a running Worker has open: the read never ran, and
 * the next one does.
 */
const WORKER_HOLDS_DATABASE = "Failed to get session commit token";
const READ_ATTEMPTS = 3;

// Asynchronous on purpose: wrangler takes seconds, and blocking the test process that long freezes its stubs and
// leaves fetch a pooled socket the Worker has already closed ("other side closed").
export async function queryDatabase(worker: WorkerName, sql: string): Promise<Record<string, unknown>[]> {
  const args = ["d1", "execute", "DB", "--local", "--persist-to", `../../${workerDir(worker)}/state`, "--json", "--command", sql];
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

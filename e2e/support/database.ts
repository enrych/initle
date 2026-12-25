// Reads of a test Worker's local D1, through wrangler. Reads only: no other process may write a Worker's D1 once it
// runs. `wrangler d1 execute` takes no bound parameters, so values in `sql` must be ones the test made.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type WorkerName, workerDir } from "./workers";

const run = promisify(execFile);

// Asynchronous on purpose: wrangler takes seconds, and blocking the test process that long freezes its stubs and
// leaves fetch a pooled socket the Worker has already closed ("other side closed").
export async function queryDatabase(worker: WorkerName, sql: string): Promise<Record<string, unknown>[]> {
  const { stdout } = await run("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local", "--persist-to", `../../${workerDir(worker)}/state`, "--json", "--command", sql], {
    cwd: "apps/server",
    encoding: "utf8",
  });
  return JSON.parse(stdout)[0].results;
}

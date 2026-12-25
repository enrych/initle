// Reads of a test Worker's local D1, through wrangler. Reads only: no other process may write a Worker's D1 once it
// runs. `wrangler d1 execute` takes no bound parameters, so values in `sql` must be ones the test made.
import { execFileSync } from "node:child_process";
import { type WorkerName, workerDir } from "./workers";

export function queryDatabase(worker: WorkerName, sql: string): Record<string, unknown>[] {
  const out = execFileSync("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local", "--persist-to", `../../${workerDir(worker)}/state`, "--json", "--command", sql], {
    cwd: "apps/server",
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out)[0].results;
}

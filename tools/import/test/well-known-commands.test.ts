// The commands that recount initials, end to end: a stubbed wrangler answers reads and applies dev files, a stubbed
// query API takes production's batches.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wrangler = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", async (original) => ({ ...(await original<typeof import("node:child_process")>()), execFileSync: wrangler.execFileSync }));
const answer = vi.hoisted(() => ({ confirmed: true }));
vi.mock("../src/confirm", async (original) => ({ ...(await original<typeof import("../src/confirm")>()), confirmed: async () => answer.confirmed }));

const LAST_INITIALS_ID = 18_000;
const MIN_VIEWS_NOW = "100000";

/** What each read answers: the last initials id, no alias past a slice (one slice), the setting's value, no entity. */
function answerRead(sql: string): Record<string, unknown>[] {
  if (sql.includes("MAX(")) return [{ lastId: LAST_INITIALS_ID }];
  if (sql.includes("offset")) return [];
  if (sql.includes('"settings"')) return [{ value: MIN_VIEWS_NOW }];
  return [];
}

describe("commands that recount initials", () => {
  beforeEach(() => {
    answer.confirmed = true;
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "account");
    vi.stubEnv("CLOUDFLARE_D1_DATABASE_ID", "database");
    vi.stubEnv("CLOUDFLARE_D1_TOKEN", "token");
    wrangler.execFileSync.mockImplementation((_command: string, args: string[]) => {
      if (!args.includes("--json")) return null;
      return JSON.stringify([{ results: answerRead(args[args.indexOf("--command") + 1]!) }]);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
    wrangler.execFileSync.mockReset();
  });

  /** Run a command to its last line: `done` printed, or an error. */
  async function run(cli: string, done: RegExp, ...args: string[]): Promise<ReturnType<typeof vi.fn>> {
    const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ success: true, errors: [], result: [] })));
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(process, "argv", "get").mockReturnValue(["node", "cli.ts", ...args]);
    await import(cli);
    await vi.waitFor(() => expect([...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls].flat().join("\n")).toMatch(done));
    return fetch;
  }

  /** The statements of each batch sent to production's query API. */
  const batchesSent = (fetch: ReturnType<typeof vi.fn>): string[][] => fetch.mock.calls.map(([, request]) => JSON.parse(request.body).batch.map((s: { sql: string }) => s.sql));
  const wranglerFiles = () => wrangler.execFileSync.mock.calls.filter(([, args]) => (args as string[]).includes("--file"));

  it("initials recount writes production through the query API, a slice a batch, once confirmed", async () => {
    const fetch = await run("../src/initials/cli", /Recounted every initials/, "recount");
    expect(batchesSent(fetch)).toEqual([[expect.stringMatching(/^WITH counted AS MATERIALIZED .* BETWEEN 1 AND 18000\)\s+UPDATE "initials" SET well_known_count/s)]]);
    expect(console.log).toHaveBeenCalledWith(`Recounted initials 1 to ${LAST_INITIALS_ID} of ${LAST_INITIALS_ID}.`);
    expect(wranglerFiles()).toEqual([]);
  });

  it("initials recount writes a dev database through wrangler, never the query API", async () => {
    const fetch = await run("../src/initials/cli", /Recounted every initials/, "recount", "--local");
    expect(fetch).not.toHaveBeenCalled();
    expect(wranglerFiles()).toHaveLength(1);
  });

  it("initials recount writes nothing unless confirmed", async () => {
    answer.confirmed = false;
    const fetch = await run("../src/initials/cli", /Not confirmed/, "recount");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("settings set-well-known-min-views writes the setting, then recounts every initials with it", async () => {
    const fetch = await run("../src/settings/cli", /Recounted every initials/, "set-well-known-min-views", "200000");
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining(`well_known_min_views: ${MIN_VIEWS_NOW} → 200000`));
    expect(batchesSent(fetch)).toEqual([
      [`UPDATE "settings" SET value = '200000' WHERE "settings"."name" = 'well_known_min_views';`],
      [expect.stringContaining("UPDATE \"initials\" SET well_known_count")],
    ]);
  });

  it("settings set-well-known-min-views refuses a value that isn't a whole number from 0, and writes nothing", async () => {
    for (const value of ["1.5", "lots", "9007199254740993"]) {
      vi.resetModules();
      vi.mocked(console.error).mockClear();
      const fetch = await run("../src/settings/cli", /whole number from 0/, "set-well-known-min-views", value);
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it("settings set-well-known-min-views writes nothing unless confirmed", async () => {
    answer.confirmed = false;
    const fetch = await run("../src/settings/cli", /Not confirmed/, "set-well-known-min-views", "200000");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("names publish recounts every initials once its files are applied", async () => {
    const batch = await mkdtemp(join(tmpdir(), "initle-batch-"));
    await writeFile(join(batch, "names.jsonl.gz"), gzipSync(""));
    await writeFile(join(batch, "names-001.sql"), "SELECT 1;\n");
    const fetch = await run("../src/names/cli", /Recounted every initials/, "publish", batch, "--remote");
    const fileApplied = wrangler.execFileSync.mock.invocationCallOrder[wrangler.execFileSync.mock.calls.findIndex(([, args]) => (args as string[]).includes("--file"))]!;
    expect(fileApplied).toBeLessThan(fetch.mock.invocationCallOrder[0]!);
    expect(batchesSent(fetch)).toEqual([[expect.stringContaining("UPDATE \"initials\" SET well_known_count")]]);
  });
});

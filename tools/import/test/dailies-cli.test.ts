// The dailies command end to end: a stubbed wrangler answers its reads, a stubbed query API takes production's write.
import { dayDate, dayNumber } from "@initle/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wrangler = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => wrangler);
vi.mock("../src/confirm", () => ({ confirmed: async () => true }));

const NOW = Date.parse("2027-03-10T12:00:00Z");
const DATE = dayDate(dayNumber(NOW) + 2);
const choiceInDatabase = { initialsId: 7, games: 0 };

describe("dailies set", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "account");
    vi.stubEnv("CLOUDFLARE_D1_DATABASE_ID", "database");
    vi.stubEnv("CLOUDFLARE_D1_TOKEN", "token");
    wrangler.execFileSync.mockImplementation((_command: string, args: string[]) =>
      args.includes("--json") ? JSON.stringify([{ results: [choiceInDatabase] }]) : null,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
    wrangler.execFileSync.mockReset();
  });

  async function runDailies(...args: string[]): Promise<ReturnType<typeof vi.fn>> {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, errors: [], result: [] })));
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(process, "argv", "get").mockReturnValue(["node", "cli.ts", ...args]);
    await import("../src/dailies/cli");
    await vi.waitFor(() => expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/Applied\.|Dry run/)));
    return fetch;
  }

  const wranglerFileWrites = () => wrangler.execFileSync.mock.calls.filter(([, args]) => (args as string[]).includes("--file"));

  it("writes production through the query API, never a file through wrangler's import", async () => {
    const fetch = await runDailies("set", DATE, "srk", "--remote");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/account/d1/database/database/query");
    const [{ sql }] = JSON.parse(request.body).batch;
    expect(sql).toContain("INSERT INTO dailies");
    expect(sql).toContain(`'${DATE}'`);
    expect(sql).toContain("'SRK'");
    expect(wranglerFileWrites()).toEqual([]);
  });

  it("writes a dev database through wrangler, never the query API", async () => {
    const fetch = await runDailies("set", DATE, "SRK", "--local");
    expect(fetch).not.toHaveBeenCalled();
    expect(wranglerFileWrites()).toHaveLength(1);
    expect(wranglerFileWrites()[0]![1]).toEqual(expect.arrayContaining(["--local", "--file"]));
  });

  it("writes nothing on a dry run", async () => {
    const fetch = await runDailies("set", DATE, "SRK");
    expect(fetch).not.toHaveBeenCalled();
    expect(wranglerFileWrites()).toEqual([]);
  });
});

// D1 through a stubbed wrangler and a stubbed query API.
import { entities, QueryBuilder } from "@initle/db";
import { afterEach, describe, expect, it, vi } from "vitest";

const wrangler = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => wrangler);

const { DEV_DATABASE, PRODUCTION, applyStatements, readRows } = await import("../src/d1");

const row = { id: 1, wikidata_id: 42 };

describe("reading D1", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    wrangler.execFileSync.mockReset();
  });

  it("retries a failed read after a pause that grows", async () => {
    vi.useFakeTimers();
    const timeout = vi.spyOn(globalThis, "setTimeout");
    wrangler.execFileSync
      .mockImplementationOnce(() => {
        throw new Error("network");
      })
      .mockImplementationOnce(() => {
        throw new Error("network");
      })
      .mockReturnValueOnce(JSON.stringify([{ results: [row] }]));
    const rows = readRows(new QueryBuilder().select({ id: entities.id, wikidata_id: entities.wikidata_id }).from(entities), DEV_DATABASE);
    await vi.runAllTimersAsync();
    expect(await rows).toEqual([row]);
    expect(wrangler.execFileSync).toHaveBeenCalledTimes(3);
    expect(timeout.mock.calls.map(([, ms]) => ms)).toEqual([2_000, 4_000]);
  });
});

describe("writing D1", () => {
  const statements = ["INSERT INTO initials (initials) VALUES ('RP');", "UPDATE entry_reviews SET decision = 'accepted' WHERE id = 1;"];

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    wrangler.execFileSync.mockReset();
  });

  function stubQueryApi(response: Response): ReturnType<typeof vi.fn> {
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "account");
    vi.stubEnv("CLOUDFLARE_D1_DATABASE_ID", "database");
    vi.stubEnv("CLOUDFLARE_D1_TOKEN", "token");
    const fetch = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("sends production its statements as one batch to the query API, never a file through wrangler's import", async () => {
    const fetch = stubQueryApi(new Response(JSON.stringify({ success: true, errors: [], result: [] })));
    await applyStatements(statements, PRODUCTION);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/account/d1/database/database/query");
    expect(request.method).toBe("POST");
    expect(request.headers.Authorization).toBe("Bearer token");
    expect(JSON.parse(request.body)).toEqual({ batch: statements.map((sql) => ({ sql })) });
    expect(wrangler.execFileSync).not.toHaveBeenCalled();
  });

  it("fails when D1 refuses the batch", async () => {
    stubQueryApi(new Response(JSON.stringify({ success: false, errors: [{ code: 7500, message: "NOT NULL constraint failed" }] }), { status: 400 }));
    await expect(applyStatements(statements, PRODUCTION)).rejects.toThrow(/HTTP 400.*NOT NULL constraint failed/);
  });

  it("applies a dev database's statements through wrangler, never the query API", async () => {
    const fetch = stubQueryApi(new Response("{}"));
    await applyStatements(statements, DEV_DATABASE);
    expect(fetch).not.toHaveBeenCalled();
    const [, args] = wrangler.execFileSync.mock.calls[0]!;
    expect(args).toEqual(expect.arrayContaining(["--local", "--file"]));
  });
});

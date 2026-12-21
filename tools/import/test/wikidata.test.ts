import { afterEach, describe, expect, it, vi } from "vitest";
import { createWikidataClient } from "../src/wikidata";

const answer = (bindings: unknown[]) => new Response(JSON.stringify({ results: { bindings } }));

describe("a Wikidata query", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("retries a 502 after a pause that grows, and never waits a negative time (the first query has no pause)", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T00:00:00.000Z") });
    const timeout = vi.spyOn(globalThis, "setTimeout");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 502, statusText: "Bad Gateway" }))
      .mockResolvedValueOnce(new Response("", { status: 504, statusText: "Gateway Timeout" }))
      .mockResolvedValueOnce(answer([{ item: { value: "http://www.wikidata.org/entity/Q1" } }]));
    vi.stubGlobal("fetch", fetch);
    const rows = createWikidataClient()("SELECT ?item WHERE {}");
    await vi.runAllTimersAsync();
    expect(await rows).toEqual([{ item: { value: "http://www.wikidata.org/entity/Q1" } }]);
    expect(fetch).toHaveBeenCalledTimes(3);
    const waits = timeout.mock.calls.map(([, ms]) => ms ?? 0);
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(0);
    expect(waits).toEqual(expect.arrayContaining([10_000, 20_000]));
  });

  it("gives up on an error a later try won't fix", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response("", { status: 400, statusText: "Bad Request" }));
    vi.stubGlobal("fetch", fetch);
    const rows = expect(createWikidataClient()("SELECT nonsense")).rejects.toThrow("Wikidata query failed (400 Bad Request).");
    await vi.runAllTimersAsync();
    await rows;
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

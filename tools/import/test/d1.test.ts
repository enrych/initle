// Reading D1 through a stubbed wrangler.
import { entities, QueryBuilder } from "@initle/db";
import { afterEach, describe, expect, it, vi } from "vitest";

const wrangler = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => wrangler);

const { DEV_DATABASE, readRows } = await import("../src/d1");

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

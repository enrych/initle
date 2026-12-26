// Reading D1 through a stubbed wrangler.
import { players } from "@initle/db";
import { afterEach, describe, expect, it, vi } from "vitest";

const wrangler = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => wrangler);

const { readsOf } = await import("../src/d1");

/** Starts the read at once: a Drizzle query otherwise waits to be awaited. */
const readNames = async () => readsOf("local").select({ id: players.id, name: players.name }).from(players);

describe("reading D1", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    wrangler.execFileSync.mockReset();
  });

  it("runs a Drizzle query as one wrangler SELECT on the named database, and reads its rows back", async () => {
    wrangler.execFileSync.mockReturnValueOnce(JSON.stringify([{ results: [{ id: 1, name: "Ada" }] }]));
    expect(await readNames()).toEqual([{ id: 1, name: "Ada" }]);
    const [, args] = wrangler.execFileSync.mock.calls[0]!;
    expect(args).toEqual(["d1", "execute", "DB", "--local", "--json", "--command", 'select "id", "name" from "players"']);
  });

  it("refuses a query with a value in it: wrangler can't bind parameters", async () => {
    const refused = { cause: expect.objectContaining({ message: expect.stringContaining("can't bind parameters") }) };
    await expect(readsOf("local").select({ id: players.id }).from(players).limit(5)).rejects.toMatchObject(refused);
    expect(wrangler.execFileSync).not.toHaveBeenCalled();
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
      .mockReturnValueOnce(JSON.stringify([{ results: [{ id: 1, name: "Ada" }] }]));
    const rows = readNames();
    await vi.runAllTimersAsync();
    expect(await rows).toHaveLength(1);
    expect(wrangler.execFileSync).toHaveBeenCalledTimes(3);
    expect(timeout.mock.calls.map(([, ms]) => ms)).toEqual([2_000, 4_000]);
  });
});

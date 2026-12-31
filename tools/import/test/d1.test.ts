// Reading D1 through a stubbed wrangler.
import { afterEach, describe, expect, it, vi } from "vitest";

const wrangler = vi.hoisted(() => ({ execFileSync: vi.fn() }));
vi.mock("node:child_process", () => wrangler);

const { DEV_DATABASE, readPuzzles, toPuzzlesInD1 } = await import("../src/d1");

const row = { pack_id: "movies", id: "movies-1", answer: "Forrest Gump", hint: "1994 film by Robert Zemeckis", aliases: '["Gump"]', source: null, imdb_id: "tt0109830" };

describe("reading D1", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    wrangler.execFileSync.mockReset();
  });

  it("reads each puzzle with its pack, hint, aliases and keys", () => {
    expect(toPuzzlesInD1([row])).toEqual([
      { pack: "movies", id: "movies-1", answer: "Forrest Gump", hint: "1994 film by Robert Zemeckis", aliases: ["Gump"], source: null, imdbId: "tt0109830" },
    ]);
  });

  it("refuses aliases that aren't a JSON list of text, instead of reading them as none", () => {
    expect(() => toPuzzlesInD1([{ ...row, aliases: "not json" }])).toThrow("D1 puzzle movies-1: aliases aren't a JSON list of text.");
    expect(() => toPuzzlesInD1([{ ...row, aliases: "[1]" }])).toThrow("aliases aren't a JSON list of text");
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
    const puzzles = readPuzzles(DEV_DATABASE);
    await vi.runAllTimersAsync();
    expect(await puzzles).toHaveLength(1);
    expect(wrangler.execFileSync).toHaveBeenCalledTimes(3);
    expect(timeout.mock.calls.map(([, ms]) => ms)).toEqual([2_000, 4_000]);
  });
});

// The fetch cache: a failure to read it is a miss, said out loud.
import { afterEach, describe, expect, it, vi } from "vitest";
import { findPack } from "../src/packs";
import { standIn } from "./stand-in";

const disk = vi.hoisted(() => ({ cache: undefined as string | Error | undefined, written: [] as string[] }));
vi.mock("node:fs/promises", () => ({
  mkdir: async () => {},
  readFile: async () => {
    if (disk.cache instanceof Error) throw disk.cache;
    if (disk.cache === undefined) throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
    return disk.cache;
  },
  writeFile: async (_: string, text: string) => void disk.written.push(text),
}));

const { loadPack } = await import("../src/wikidata-source");

const ITEMS = `wd:Q7 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860; wikibase:sitelinks 40; rdfs:label "Second Hand Rain"@en.`;

describe("the fetch cache", () => {
  afterEach(() => {
    disk.cache = undefined;
    disk.written = [];
    vi.restoreAllMocks();
  });

  it("fetches quietly when there is no cache yet", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cached = await loadPack(findPack("songs"), standIn(ITEMS).query, { floor: 10 });
    expect(cached.items.map((i) => i.qid)).toEqual(["Q7"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("says why it fetches again when the cache can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    disk.cache = "{ cut short";
    const cached = await loadPack(findPack("songs"), standIn(ITEMS).query, { floor: 10 });
    expect(cached.items.map((i) => i.qid)).toEqual(["Q7"]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^songs: the cache can't be read \(.+\); fetching again\.$/));
  });
});

// The publish step against a stubbed D1: which files it writes, and what goes in each.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeBatch, type Batch, type Puzzle } from "../src/batch";

const d1 = vi.hoisted(() => ({ rows: [] as { pack_id: string; id: string; answer: string; aliases: string; source: string | null }[] }));

vi.mock("../src/d1", async (original) => {
  const real = await original<typeof import("../src/d1")>();
  return {
    ...real,
    announceReads: () => {},
    readExisting: (pack: string) => d1.rows.filter((r) => r.pack_id === pack).map((r) => ({ id: r.id, answer: r.answer, aliases: JSON.parse(r.aliases), source: r.source })),
    readSources: () => new Map(d1.rows.filter((r) => r.source).map((r) => [r.source!, r.id])),
    readBars: () => new Map([["movies", 40]]),
    applySql: vi.fn(),
  };
});

const { publishStep, PART_SIZE } = await import("../src/publish");

const puzzle = (n: number): Puzzle => ({
  pack: "movies",
  answer: `Title Number ${n}`,
  hint: "film by Robert Zemeckis",
  about: null,
  aliases: [],
  source: `wikidata:Q${n}`,
  sitelinks: 50,
  year: 1994,
});

function batchOf(puzzles: Puzzle[]): Batch {
  return {
    name: "test",
    createdAt: "2026-12-22T00:00:00.000Z",
    packs: { movies: { threshold: 40, limit: null, available: { 40: puzzles.length }, fetched: puzzles.length, fetchedAt: "2026-12-01T00:00:00.000Z" } },
    puzzles,
    rejects: [],
    refresh: [{ pack: "movies", id: "movies-1", source: "wikidata:Q999999", sitelinks: 75 }],
  };
}

async function publish(batch: Batch): Promise<{ dir: string; files: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), "initle-publish-"));
  await writeBatch(dir, batch);
  await publishStep(dir, { db: "local", target: null });
  return { dir, files: readdirSync(dir).filter((f) => f.startsWith("publish")).sort() };
}

describe("the publish step", () => {
  afterEach(() => {
    d1.rows = [];
    vi.restoreAllMocks();
  });

  it("writes one publish.sql for a small batch, with the popularity updates", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { dir, files } = await publish(batchOf([puzzle(1), puzzle(2)]));
    expect(files).toEqual(["publish.sql"]);
    const sql = readFileSync(join(dir, "publish.sql"), "utf8");
    expect(sql).toMatch(/^-- Batch test: 2 puzzles from Wikidata/);
    expect(sql.match(/^INSERT/gm)).toHaveLength(2);
    expect(sql).toContain("UPDATE puzzles SET popularity = 75 WHERE id = 'movies-1' AND popularity <> 75;");
  });

  it("splits a batch past PART_SIZE into numbered parts, the popularity updates in the first only", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const puzzles = Array.from({ length: PART_SIZE + 1 }, (_, n) => puzzle(n + 1));
    const { dir, files } = await publish(batchOf(puzzles));
    expect(files).toEqual(["publish-1.sql", "publish-2.sql"]);
    const [first, second] = files.map((f) => readFileSync(join(dir, f), "utf8"));
    expect(first).toMatch(/^-- Batch test, part 1 of 2: 10000 puzzles/);
    expect(second).toMatch(/^-- Batch test, part 2 of 2: 1 puzzles/);
    expect(first).toContain("UPDATE puzzles SET popularity");
    expect(second).not.toContain("UPDATE puzzles SET popularity");
  });

  it("leaves out what D1 has now, by source in any pack or by answer in the pack", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    d1.rows = [
      { pack_id: "worldmovies", id: "worldmovies-1", answer: "Other", aliases: "[]", source: "wikidata:Q1" },
      { pack_id: "movies", id: "movies-7", answer: "title number 2", aliases: "[]", source: null },
    ];
    const { dir } = await publish(batchOf([puzzle(1), puzzle(2), puzzle(3)]));
    const sql = readFileSync(join(dir, "publish.sql"), "utf8");
    expect(sql.match(/^INSERT/gm)).toHaveLength(1);
    expect(sql).toContain("'wikidata:Q3'");
    expect(log).toHaveBeenCalledWith("Skipped, already in D1: wikidata:Q1 (worldmovies-1), wikidata:Q2 (movies-7).");
  });
});

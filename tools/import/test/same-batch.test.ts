// The same cached input must give the same batch, byte for byte: fixtures/same-batch/expected is what the tool gives for
// a made-up cache, and changes only with an agreed change to the output.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeBatch } from "../src/batch-files";
import { reviewMarkdown } from "../src/review-markdown";
import { buildBatch } from "../src/build";
import type { PuzzleInD1 } from "../src/d1";
import { indexPuzzlesInD1 } from "../src/in-d1";
import { findPack } from "../src/packs";
import { publishSql } from "../src/publish";
import { titleOf, type CachedPack } from "../src/wikidata-source";
import { alreadyInD1 } from "../src/review";

const FIXTURE = join(import.meta.dirname, "fixtures", "same-batch");
const read = (path: string) => readFileSync(join(FIXTURE, path), "utf8");
/** The fixture's puzzles in D1, recorded by pack (before hints and IMDb ids were read: none). */
type RecordedPuzzle = Omit<PuzzleInD1, "pack" | "hint" | "imdbId">;
const inD1 = (path: string) =>
  indexPuzzlesInD1(
    Object.entries(JSON.parse(read(path)) as Record<string, RecordedPuzzle[]>).flatMap(([pack, list]) => list.map((p) => ({ ...p, pack, hint: "", imdbId: null }))),
  );
/** The packs the fixture was recorded with. */
const FIXTURE_PACKS = ["movies", "bollywood", "tv", "songs", "books"].map(findPack);

function build() {
  const packs = FIXTURE_PACKS.map((pack) => {
    const cached = JSON.parse(read(`cache/${pack.id}.json`)) as CachedPack;
    return { pack, loaded: { fetchedAt: cached.fetchedAt, titles: cached.items.map(titleOf) } };
  });
  return buildBatch("2026-12-22-all", new Date("2026-12-22T09:30:00.000Z"), { packs, inD1: inD1("existing.json") });
}

describe("the same cache gives the same batch", () => {
  it("build: batch.json, batch.csv and review.md", async () => {
    const dir = mkdtempSync(join(tmpdir(), "initle-import-"));
    await writeBatch(dir, build());
    for (const file of ["batch.json", "batch.csv", "review.md"]) {
      expect(readFileSync(join(dir, file), "utf8"), file).toBe(read(`expected/built/${file}`));
    }
  });

  it("publish: publish.sql", () => {
    const batch = build();
    expect(publishSql(batch.puzzles, `Batch ${batch.name}`, batch.refresh)).toBe(read("expected/built/publish.sql"));
  });

  it("review, once D1 has some of them: review.md", () => {
    const batch = build();
    const found = alreadyInD1(batch.puzzles, inD1("existing-later.json"));
    expect(reviewMarkdown(batch, new Set(found.keys()))).toBe(read("expected/reviewed/review.md"));
  });
});

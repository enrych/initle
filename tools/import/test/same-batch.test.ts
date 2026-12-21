// The same cached input must give the same batch, byte for byte. fixtures/same-batch/expected was recorded with the
// tool before its rewrite (#143), then publish.sql, the counts table and batch.json's refresh again for #144 (popularity,
// initials, ids from the item, guarded INSERTs); the titles and names are made up.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { reviewMarkdown, writeBatch } from "../src/batch";
import { buildBatch } from "../src/build";
import type { Existing } from "../src/d1";
import { findPack } from "../src/packs";
import { publishSql } from "../src/publish";
import { alreadyInD1 } from "../src/review";

const FIXTURE = join(import.meta.dirname, "fixtures", "same-batch");
const read = (path: string) => readFileSync(join(FIXTURE, path), "utf8");
const existingByPack = (path: string) => JSON.parse(read(path)) as Record<string, Existing[]>;
/** The packs the fixture was recorded with. */
const FIXTURE_PACKS = ["movies", "bollywood", "tv", "songs", "books"].map(findPack);
const sourcesOf = (existing: Record<string, Existing[]>) =>
  new Map(Object.values(existing).flatMap((list) => list.filter((e) => e.source).map((e) => [e.source!, e.id] as const)));

function build() {
  const existing = existingByPack("existing.json");
  const packs = FIXTURE_PACKS.map((pack) => ({ pack, cached: JSON.parse(read(`cache/${pack.id}.json`)), existing: existing[pack.id] ?? [] }));
  return buildBatch("2026-12-22-all", new Date("2026-12-22T09:30:00.000Z"), { packs, sourcesInD1: sourcesOf(existing) });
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
    const laterByPack = existingByPack("existing-later.json");
    const later = Object.entries(laterByPack).flatMap(([pack, list]) => list.map((e) => ({ ...e, pack })));
    const found = alreadyInD1(batch.puzzles, later, sourcesOf(laterByPack));
    expect(reviewMarkdown(batch, new Set(found.keys()))).toBe(read("expected/reviewed/review.md"));
  });
});

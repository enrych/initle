// batch.json is edited by hand between build and publish, so reading it is a boundary: what passes is the typed batch.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readBatch } from "../src/batch-files";

const FIXTURE = join(import.meta.dirname, "fixtures", "same-batch", "expected", "built", "batch.json");
const fixture = () => JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, unknown> & { puzzles: Record<string, unknown>[]; refresh?: Record<string, unknown>[] };

function readEdited(edit: (batch: ReturnType<typeof fixture>) => void) {
  const batch = fixture();
  edit(batch);
  const dir = mkdtempSync(join(tmpdir(), "initle-batch-"));
  writeFileSync(join(dir, "batch.json"), JSON.stringify(batch));
  return readBatch(dir);
}

describe("reading batch.json", () => {
  it("reads a batch as build wrote it", async () => {
    expect(await readEdited(() => {})).toEqual(fixture());
  });

  it.each<[string, (batch: ReturnType<typeof fixture>) => void, string]>([
    ["a popularity that isn't a whole number", (b) => (b.refresh![0]!.sitelinks = "75; DELETE FROM puzzles"), "refresh.0.sitelinks"],
    ["a missing popularity", (b) => delete b.refresh![0]!.sitelinks, "refresh.0.sitelinks"],
    ["a negative popularity", (b) => (b.puzzles[0]!.sitelinks = -1), "puzzles.0.sitelinks"],
    ["a puzzle id that isn't a pack's", (b) => (b.refresh![0]!.id = "x'); DROP TABLE puzzles; --"), "refresh.0.id"],
    ["a bad source", (b) => (b.puzzles[0]!.source = "imdb:tt0109830"), "puzzles.0.source"],
    ["an unknown pack", (b) => (b.puzzles[0]!.pack = "nopack"), "puzzles.0.pack"],
    ["a field it doesn't know", (b) => (b.puzzles[0]!.extra = 1), "puzzles.0"],
    ["no refresh list", (b) => delete b.refresh, "refresh"],
    ["aliases that aren't text", (b) => (b.puzzles[0]!.aliases = [1]), "puzzles.0.aliases.0"],
  ])("refuses %s", async (_, edit, path) => {
    await expect(readEdited(edit)).rejects.toThrow(new RegExp(`batch\\.json.*\\n.*${path.replaceAll(".", "\\.")}\\b`));
  });
});

// A batch on disk, in tools/import/batches (gitignored: it holds answers, and the repo is public): batch.json (what
// publish reads), batch.csv (for a spreadsheet) and review.md.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseBatch, type Batch } from "./batch";
import { batchCsv } from "./batch-csv";
import { reviewMarkdown } from "./review-markdown";

export const BATCHES_DIR = join(import.meta.dirname, "..", "batches");

/** Writes the three files. `nowInD1`: sources a later review found in D1, marked in review.md. */
export async function writeBatch(dir: string, batch: Batch, nowInD1?: ReadonlySet<string>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "batch.json"), JSON.stringify(batch, null, 2) + "\n");
  await writeFile(join(dir, "batch.csv"), batchCsv(batch.puzzles));
  await writeFile(join(dir, "review.md"), reviewMarkdown(batch, nowInD1));
}

/** The batch as the owner left it: it is edited by hand, and publish writes SQL from it. */
export async function readBatch(dir: string): Promise<Batch> {
  const file = join(dir, "batch.json");
  return parseBatch(JSON.parse(await readFile(file, "utf8")), file);
}

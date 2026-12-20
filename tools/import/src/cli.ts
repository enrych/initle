// Import pipeline: Wikidata → puzzles (#104). Usage (from the repo root):
//   pnpm --filter @initle/import import fetch <pack…|all> [--refresh]
//   pnpm --filter @initle/import import build <pack…|all> [--threshold N] [--limit N] [--out DIR] [--local]
//   pnpm --filter @initle/import import review <DIR> [--local]
//   pnpm --filter @initle/import import publish <DIR> [--remote | --local]
// Reads of D1 are SELECTs (remote by default, --local for the dev database). publish only writes DIR/publish.sql,
// unless --remote (or --local) is given and the typed confirmation matches. Packs: src/packs.ts.
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { apply, readExisting, type Where } from "./d1";
import { packList, packSpec } from "./packs";
import { alreadyInD1, buildPack } from "./pipeline";
import { readBatch, thresholdsTable, writeBatch, type Batch, type PackInfo } from "./review";
import { publishSql } from "./sql";
import { fetchCached } from "./wikidata";

/** Where batches go by default. Gitignored: they hold answers, and the repo is public. */
const BATCHES = join(import.meta.dirname, "..", "batches");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    refresh: { type: "boolean" },
    threshold: { type: "string" },
    limit: { type: "string" },
    out: { type: "string" },
    local: { type: "boolean" },
    remote: { type: "boolean" },
  },
});
const [command, ...args] = positionals;
const reads: Where = values.local ? "local" : "remote";
/** Say which database is read before reading it: REMOTE is production. */
function announceReads() {
  console.log(reads === "remote" ? "Reading REMOTE D1 (production), read-only: SELECTs only." : "Reading LOCAL D1 (dev database), read-only.");
}
const int = (v: string | undefined) => (v === undefined ? undefined : Math.max(1, Number.parseInt(v, 10)));

async function fetchCommand() {
  for (const spec of packList(args)) {
    const cached = await fetchCached(spec, { refresh: values.refresh });
    const counts = spec.thresholds.map((t) => `≥${t}: ${cached.items.filter((i) => i.sitelinks >= t).length}`).join(", ");
    console.log(`${spec.id}: ${cached.items.length} items (≥${cached.floor} sitelinks, fetched ${cached.fetchedAt}); ${counts}`);
  }
}

async function buildCommand() {
  const specs = packList(args);
  const batch: Batch = { name: "", createdAt: new Date().toISOString(), packs: {}, puzzles: [], rejects: [] };
  const limit = int(values.limit);
  announceReads();
  for (const spec of specs) {
    const threshold = int(values.threshold) ?? spec.threshold;
    const cached = await fetchCached(spec, { floor: Math.min(spec.floor, threshold) });
    const existing = readExisting(spec.id, reads);
    const available: Record<string, number> = {};
    for (const t of [...new Set([...spec.thresholds, threshold])].sort((a, b) => a - b)) {
      available[t] = buildPack(spec, cached.items, existing, { threshold: t }).puzzles.length;
    }
    const { puzzles, rejects } = buildPack(spec, cached.items, existing, { threshold, limit });
    const info: PackInfo = { threshold, limit: limit ?? null, available, fetched: cached.items.length, fetchedAt: cached.fetchedAt };
    batch.packs[spec.id] = info;
    batch.puzzles.push(...puzzles);
    batch.rejects.push(...rejects);
    console.log(`${spec.id}: ${existing.length} in D1; ${puzzles.length} new in batch, ${rejects.length} rejected`);
  }
  const dir = resolve(values.out ?? join(BATCHES, `${batch.createdAt.slice(0, 10)}-${specs.map((s) => s.id).join("-")}`));
  batch.name = dir.slice(dir.lastIndexOf("/") + 1);
  await writeBatch(dir, batch);
  console.log(`\n${thresholdsTable(batch.packs)}\n\nBatch: ${dir} (review.md, batch.csv, batch.json)`);
}

/** The batch's puzzles that D1 has now. */
function recheck(batch: Batch): Map<string, string> {
  announceReads();
  const existing = Object.keys(batch.packs).flatMap((pack) => readExisting(packSpec(pack).id, reads).map((e) => ({ ...e, pack })));
  return alreadyInD1(batch.puzzles, existing);
}

async function reviewCommand() {
  const dir = resolve(args[0] ?? "");
  const batch = await readBatch(dir);
  const found = recheck(batch);
  await writeBatch(dir, batch, new Set(found.keys()));
  for (const pack of Object.keys(batch.packs)) {
    console.log(`${pack}: ${batch.puzzles.filter((p) => p.pack === pack).length} new, ${batch.rejects.filter((r) => r.pack === pack).length} rejected`);
  }
  console.log(found.size ? `${found.size} of them are in D1 now: ${[...found].map(([s, id]) => `${s} (${id})`).join(", ")}` : "None of them is in D1 yet.");
  console.log(`Review: ${join(dir, "review.md")}`);
}

async function publishCommand() {
  const dir = resolve(args[0] ?? "");
  const batch = await readBatch(dir);
  if (values.remote && values.local) throw new Error("Pick --remote or --local, not both.");
  const target: Where | null = values.remote ? "remote" : values.local ? "local" : null;
  const found = recheck(batch);
  if (found.size) throw new Error(`Already in D1, remove them from batch.json first: ${[...found].map(([s, id]) => `${s} (${id})`).join(", ")}`);
  const file = join(dir, "publish.sql");
  await writeFile(file, publishSql(batch.puzzles, `Batch ${batch.name}`));
  console.log(`Wrote ${file}: ${batch.puzzles.length} INSERTs.`);
  if (!target) {
    console.log("Nothing applied. To publish: run again with --remote (asks to confirm), or apply the file yourself.");
    return;
  }
  const word = `publish ${batch.puzzles.length}`;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Apply ${batch.puzzles.length} puzzles to the ${target.toUpperCase()} database? Type "${word}" to confirm: `);
  rl.close();
  if (answer.trim() !== word) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  apply(file, target);
  console.log("Applied.");
}

const commands: Record<string, () => Promise<void>> = { fetch: fetchCommand, build: buildCommand, review: reviewCommand, publish: publishCommand };
const run = commands[command ?? ""];
if (!run) {
  console.error("Usage: import fetch|build <pack…|all> · import review|publish <batch dir>   (see src/cli.ts)");
  process.exit(1);
}
run().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

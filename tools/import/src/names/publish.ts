// Publish: a names batch written to D1, its SQL files in order, after a typed confirmation. Each file upserts its
// entities by Wikidata item (an entity keeps its id across imports) and brings their aliases up to date, so every file
// can be applied again; the files applied are recorded in the batch, and a run stopped partway (a lost connection, a daily
// limit) carries on from the first file not applied. Without a target it is a dry run: the plan only.
import { appendFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface as createPrompt } from "node:readline/promises";
import { and, asc, entities, entityAliases, getTableConfig, gt, isNotNull, QueryBuilder } from "@initle/db";
import { createHash } from "node:crypto";
import { applySql, type Database, nameOf, readRows } from "../d1";
import { type BuiltName, readBuiltNames } from "./build";
import { removedEntitiesSql } from "./entities-sql";

// Under D1's 50 MB result: ids only.
const IDS_PER_READ = 500_000;
const REMOVED_ENTITIES_FILE = "removed-entities.sql";
const ENTITIES_SHOWN = 3;
// Each alias row also writes the trigram index (entity_aliases_trigram), counted here as one more row.
const TRIGRAM_WRITES_PER_ALIAS = 1;

type PublishPlan = { files: string[]; entities: number; aliases: number; removed: number; shown: BuiltName[] };

export async function publishStep(dir: string, { db, target }: { db: Database; target: Database | null }): Promise<void> {
  const removed = await removedEntities(dir, db);
  await rm(join(dir, REMOVED_ENTITIES_FILE), { force: true });
  // wrangler refuses a file with no statements, so there is no such file when no entity is removed.
  if (removed.length) await writeFile(join(dir, REMOVED_ENTITIES_FILE), removedEntitiesSql(removed).join("\n") + "\n");
  const plan = await planOf(dir, removed.length);
  printPlan(plan);
  if (!target) {
    console.log("Dry run: nothing applied. To publish: run again with --remote (asks to confirm).");
    return;
  }
  const applied = await appliedFiles(dir, target);
  const toApply = plan.files.filter((file) => !applied.has(file));
  if (!toApply.length) {
    console.log(`Every file is already applied to ${nameOf(target)} (${progressFile(target)}); delete it to publish again.`);
    return;
  }
  if (!(await confirmed(`publish ${toApply.length}`, `Apply ${toApply.length} of ${plan.files.length} files to the ${nameOf(target)} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  for (const file of toApply) {
    applySql(join(dir, file), target);
    await appendFile(join(dir, progressFile(target)), `${file}\n`);
    console.log(`Applied ${file}.`);
  }
}

/** The Wikidata items D1 has an entity for that the batch hasn't. */
async function removedEntities(dir: string, db: Database): Promise<number[]> {
  const batch = new Set<number>();
  for await (const entity of readBuiltNames(dir)) batch.add(entity.wikidataId);
  const removed: number[] = [];
  for (let after = 0; ; ) {
    const rows = await readRows<{ id: number; wikidata_id: number }>(
      new QueryBuilder()
        .select({ id: entities.id, wikidata_id: entities.wikidata_id })
        .from(entities)
        .where(and(gt(entities.id, after), isNotNull(entities.wikidata_id)))
        .orderBy(asc(entities.id))
        .limit(IDS_PER_READ),
      db,
    );
    for (const row of rows) if (!batch.has(row.wikidata_id)) removed.push(row.wikidata_id);
    if (rows.length < IDS_PER_READ) return removed;
    after = rows.at(-1)!.id;
  }
}

async function planOf(dir: string, removed: number): Promise<PublishPlan> {
  const files = (await readdir(dir)).filter((file) => /^names-\d+\.sql$/.test(file)).sort();
  const plan: PublishPlan = { files: removed ? [...files, REMOVED_ENTITIES_FILE] : files, entities: 0, aliases: 0, removed, shown: [] };
  for await (const entity of readBuiltNames(dir)) {
    plan.entities++;
    plan.aliases += entity.aliases.length;
    if (plan.shown.length < ENTITIES_SHOWN) plan.shown.push(entity);
  }
  return plan;
}

function printPlan(plan: PublishPlan): void {
  console.log(`${plan.files.length} files: ${plan.entities} entities and ${plan.aliases} aliases upserted; ${plan.removed} entities D1 has that the batch hasn't lose their import aliases.`);
  console.log(`D1 rows written on a first publish, about: ${rowsWritten(plan)} (each row counts once per index it's in).`);
  for (const entity of plan.shown) console.log(`  Q${entity.wikidataId} ${entity.label} (${entity.wikipediaViews} views): ${entity.aliases.map((a) => `${a.initials}:${a.matchKey}`).join(", ")}`);
}

/** D1 counts a row written once for the table and once for each index; a later publish writes only what changed. */
function rowsWritten(plan: PublishPlan): number {
  const writesPerRow = (table: typeof entities | typeof entityAliases) => 1 + getTableConfig(table).indexes.length;
  return plan.entities * writesPerRow(entities) + plan.aliases * (writesPerRow(entityAliases) + TRIGRAM_WRITES_PER_ALIAS);
}

async function appliedFiles(dir: string, target: Database): Promise<Set<string>> {
  try {
    return new Set((await readFile(join(dir, progressFile(target)), "utf8")).split("\n").filter(Boolean));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
}

/** The record of files applied, one per database: applied-remote.txt, applied-local.txt, applied-local-<state dir hash>.txt. */
function progressFile(target: Database): string {
  if (target.where === "remote" || !target.persistTo) return `applied-${target.where}.txt`;
  return `applied-local-${createHash("sha256").update(target.persistTo).digest("hex").slice(0, 8)}.txt`;
}

async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createPrompt({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}

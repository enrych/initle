// The review queue's command: `pnpm --filter @initle/import run reviews <step>`. README.md, "Review queue", has the steps.
import { parseArgs } from "node:util";
import { QueryBuilder, and, desc, entities, entryReviews, eq, isNotNull, isNull, liveEntities } from "@initle/db";
import { applyWhenConfirmed } from "../confirm";
import { type Database, announceReads, databaseOf, readRows } from "../d1";
import { readNewEntity } from "../entities/new-entity";
import { type Decided, type EntryReview, type NewAlias, acceptedAsNewEntitySql, acceptedSql, decisionNoteOf, rejectedSql } from "./reviews-sql";

const USAGE = `Usage: pnpm --filter @initle/import run reviews <step> [--local [--persist-to DIR]]
  list                                         the undecided reports, the commonest first
  decided                                      the decided reports with their notes, the latest first
  accept <id> [--entity <entities.id> --alias "As Written"] [--note "Why"]
                                               a should_count needs the entity it names and the alias as written
  accept <id> --new-entity --label "As Written" --class <entity class> [--description "What it is"] [--note "Why"]
                                               a should_count of something not in the index, added by hand
  reject <id> [--note "Why"]`;
/** Reports listed at once: the commonest undecided, or the latest decided. */
const LISTED = 50;

const { positionals, values: flags } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: "boolean" },
    "persist-to": { type: "string" },
    entity: { type: "string" },
    alias: { type: "string" },
    "new-entity": { type: "boolean" },
    label: { type: "string" },
    class: { type: "string" },
    description: { type: "string" },
    note: { type: "string" },
  },
});
const [step, id] = positionals;
/** Production unless --local; written only after a typed confirmation. */
const db: Database = databaseOf(flags);

async function main(): Promise<void> {
  switch (step) {
    case "list":
      return listReviews();
    case "decided":
      return listDecided();
    case "accept":
      if (flags["new-entity"]) return decide(acceptedAsNewEntitySql(await readReview(), await newEntity(), decidedNow()));
      return decide(acceptedSql(await readReview(), await requireLiveEntity(newAlias()), decidedNow()));
    case "reject":
      return decide(rejectedSql(await readReview(), decidedNow()));
    default:
      throw new Error(USAGE);
  }
}

async function listReviews(): Promise<void> {
  announceReads(db);
  const query = new QueryBuilder()
    .select({ id: entryReviews.id, initials: entryReviews.initials, entry: entryReviews.entry, reason: entryReviews.reason, entity_id: entryReviews.entity_id, label: entities.label, occurrences: entryReviews.occurrences })
    .from(entryReviews)
    .leftJoin(entities, eq(entities.id, entryReviews.entity_id))
    .where(isNull(entryReviews.decision))
    .orderBy(desc(entryReviews.occurrences), entryReviews.id)
    .limit(LISTED);
  console.table(await readRows(query, db));
}

/** Past decisions and why: what keeps the next one consistent. */
async function listDecided(): Promise<void> {
  announceReads(db);
  const query = new QueryBuilder()
    .select({
      id: entryReviews.id,
      initials: entryReviews.initials,
      entry: entryReviews.entry,
      reason: entryReviews.reason,
      label: entities.label,
      decision: entryReviews.decision,
      decision_note: entryReviews.decision_note,
    })
    .from(entryReviews)
    .leftJoin(entities, eq(entities.id, entryReviews.entity_id))
    .where(isNotNull(entryReviews.decision))
    .orderBy(desc(entryReviews.reviewed_at), desc(entryReviews.id))
    .limit(LISTED);
  console.table(await readRows(query, db));
}

async function readReview(): Promise<EntryReview> {
  announceReads(db);
  const query = new QueryBuilder()
    .select({ id: entryReviews.id, initials: entryReviews.initials, entry: entryReviews.entry, reason: entryReviews.reason, entity_id: entryReviews.entity_id })
    .from(entryReviews)
    .where(and(eq(entryReviews.id, reviewId()), isNull(entryReviews.decision)));
  const [review] = await readRows<EntryReview>(query, db);
  if (!review) throw new Error(`No undecided report ${reviewId()}.`);
  return review;
}

/** The alias a should_count is accepted as, refused when its entity is removed or was never there. */
async function requireLiveEntity(alias: NewAlias | null): Promise<NewAlias | null> {
  if (alias === null) return null;
  const [entity] = await readRows<{ id: number }>(new QueryBuilder().select({ id: liveEntities.id }).from(liveEntities).where(eq(liveEntities.id, alias.entityId)), db);
  if (!entity) throw new Error(`No live entity ${alias.entityId}.`);
  return alias;
}

/** The entity a should_count is accepted as when the index hasn't it. */
async function newEntity() {
  if (flags.entity !== undefined || flags.alias !== undefined) throw new Error(USAGE);
  return readNewEntity({ label: flags.label, class: flags.class, description: flags.description }, db);
}

const decide = (statements: string[]) => applyWhenConfirmed(statements, "decide", db);

function reviewId(): number {
  const parsed = Number(id);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(USAGE);
  return parsed;
}

const decidedNow = (): Decided => ({ at: Date.now(), note: decisionNoteOf(flags.note) });

/** The entity and alias a should_count is accepted as, when given. */
function newAlias(): NewAlias | null {
  if (flags.entity === undefined) return null;
  const entityId = Number(flags.entity);
  if (!Number.isInteger(entityId) || entityId <= 0 || !flags.alias) throw new Error(USAGE);
  return { entityId, alias: flags.alias };
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

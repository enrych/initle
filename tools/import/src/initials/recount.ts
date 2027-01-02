// Every initials' well_known_count brought up to date (@initle/db's recountWellKnownSql), in slices of consecutive
// initials ids, each its own statement and its own batch: one statement over every alias (7.65M in production) would
// risk D1's query limit. Production is written through the query API, which doesn't lock it, so it runs at any time;
// stopped partway, it is run again from the start, as a slice writes only the counts that changed.
import { QueryBuilder, and, entityAliases, gte, initials, isNull, sql } from "@initle/db";
import { type Database, applyStatements, nameOf, readRows } from "../d1";
import { type InitialsSlice, recountSliceSql } from "./recount-sql";

/**
 * The live aliases a slice reads at most, unless one initials alone has more (S has about 97,000). In production-size
 * data (January 2027) the costliest slice of 100,000 took 0.6 s warm and 3 s cold locally, against D1's 30 s a query.
 */
export const ALIASES_PER_SLICE = 100_000;

export async function recountAllInitials(db: Database): Promise<void> {
  const lastId = await readLastInitialsId(db);
  console.log(`Recounting well_known_count of initials 1 to ${lastId} on the ${nameOf(db)} database, about ${ALIASES_PER_SLICE.toLocaleString("en")} aliases a statement.`);
  for (let firstId = 1; firstId <= lastId; ) {
    const slice = await readSlice(firstId, lastId, db);
    await applyStatements([recountSliceSql(slice)], db);
    console.log(`Recounted initials ${slice.firstId} to ${slice.lastId} of ${lastId}.`);
    firstId = slice.lastId + 1;
  }
  console.log("Recounted every initials.");
}

async function readLastInitialsId(db: Database): Promise<number> {
  const [row] = await readRows<{ lastId: number | null }>(new QueryBuilder().select({ lastId: sql<number | null>`MAX(${initials.id})`.as("lastId") }).from(initials), db);
  return row?.lastId ?? 0;
}

/**
 * The slice from `firstId`: up to the initials before the one the live alias ALIASES_PER_SLICE on from it is under
 * (read off entity_aliases_live_match, in initials id order), or only `firstId` when it alone has more; the rest when
 * fewer are left.
 */
async function readSlice(firstId: number, lastId: number, db: Database): Promise<InitialsSlice> {
  const query = new QueryBuilder()
    .select({ initials_id: entityAliases.initials_id })
    .from(entityAliases)
    .where(and(isNull(entityAliases.deleted_at), gte(entityAliases.initials_id, firstId)))
    .orderBy(entityAliases.initials_id)
    .limit(1)
    .offset(ALIASES_PER_SLICE);
  const [next] = await readRows<{ initials_id: number }>(query, db);
  if (!next) return { firstId, lastId };
  return { firstId, lastId: Math.max(firstId, next.initials_id - 1) };
}

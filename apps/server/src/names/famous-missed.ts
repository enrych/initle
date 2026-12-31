// "Famous ones you missed": what a reveal shows of the entities nobody named.
import type { EntityId, NamedEntity } from "@initle/core";
import { database } from "@initle/db/d1";
import { ENTITY_QUERIES } from "./entity-queries";

/** The most entities a reveal lists as missed: enough to recognise a few, short enough to read. */
export const FAMOUS_MISSED_MAX = 10;

/**
 * The best-known entities with an alias under `initials` that the game didn't name, nor would have by an entry it made
 * (another entity spelt like one named), most viewed first, at most FAMOUS_MISSED_MAX.
 */
export async function famousMissed(db: D1Database, initials: string, foundEntityIds: readonly EntityId[]): Promise<NamedEntity[]> {
  return ENTITY_QUERIES.famousEntities(database(db), initials, foundEntityIds, FAMOUS_MISSED_MAX);
}

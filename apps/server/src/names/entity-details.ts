// An entity's details, opened from a reveal to learn what it is: read only when a player asks, never with the reveal.
import type { EntityDetails } from "@initle/core";
import { database } from "@initle/db/d1";
import { ENTITY_QUERIES } from "./entity-queries";

/** The most other aliases an entity's details list: enough to recognise it by, short enough for a phone. */
export const OTHER_ALIASES_MAX = 3;

/** The details of the live entity `entityId`, or null when there is none. */
export async function loadEntityDetails(db: D1Database, entityId: number): Promise<EntityDetails | null> {
  const orm = database(db);
  const [[about], otherAliases] = await orm.batch([ENTITY_QUERIES.entityAbout(orm, entityId), ENTITY_QUERIES.otherAliasesOf(orm, entityId, OTHER_ALIASES_MAX)]);
  if (!about) return null;
  const total = otherAliases[0]?.total ?? 0;
  return { ...about, otherAliases: otherAliases.map((row) => row.alias), moreOtherAliases: total - otherAliases.length };
}

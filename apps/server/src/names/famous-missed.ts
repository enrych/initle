// "Famous ones you missed": what a reveal shows of the entities nobody named.
import { type EntityId, type NamedEntity, naturalAlias } from "@initle/core";
import { database } from "@initle/db/d1";
import { ENTITY_QUERIES, type MissedAlias } from "./entity-queries";
import type { EntryPlace } from "./entry-receipt";

/** The best-known missed entities a reveal always lists: the ones a player kicks themself for. */
export const MISSED_BEST_KNOWN = 5;
/** Other well-known missed entities a reveal lists, drawn per game: so reveals show more of what was possible. */
export const MISSED_SAMPLED = 5;
/** The most entities a reveal lists as missed: enough to recognise a few, short enough to read. */
export const FAMOUS_MISSED_MAX = MISSED_BEST_KNOWN + MISSED_SAMPLED;

/**
 * The entities with an alias under the place's initials that its game didn't name, nor would have by an entry it made
 * (another entity spelt like one named): the MISSED_BEST_KNOWN most viewed, then up to MISSED_SAMPLED other well-known
 * ones drawn by the game, so a reveal read again shows the same. Each part most viewed first, each entity by its
 * naturalAlias under the initials; one D1 trip.
 */
export async function famousMissed(db: D1Database, place: EntryPlace, foundEntityIds: readonly EntityId[]): Promise<NamedEntity[]> {
  const pick = { bestKnown: MISSED_BEST_KNOWN, sampled: MISSED_SAMPLED, sampleSeed: seedOf(place.game) };
  const aliases = await ENTITY_QUERIES.missedEntities(database(db), place.initials, foundEntityIds, pick);
  return showByNaturalAlias(aliases);
}

/**
 * Each entity once, in the order the rows list them, by the most natural of its aliases. Chosen here, not in SQL: the
 * choice reads the label's words as the names data splits them (accents, hyphens, dotted letters).
 */
function showByNaturalAlias(rows: readonly MissedAlias[]): NamedEntity[] {
  const aliasesByEntity = new Map<EntityId, { row: MissedAlias; aliases: [string, ...string[]] }>();
  for (const row of rows) {
    const entity = aliasesByEntity.get(row.entityId);
    if (entity) entity.aliases.push(row.alias);
    else aliasesByEntity.set(row.entityId, { row, aliases: [row.alias] });
  }
  return [...aliasesByEntity.values()].map(({ row, aliases }) => ({ entityId: row.entityId, alias: naturalAlias(row.label, aliases), entityClass: row.entityClass }));
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** A whole number the game's id decides (32-bit FNV-1a), different from game to game. */
function seedOf(game: string): number {
  let hash = FNV_OFFSET;
  for (let k = 0; k < game.length; k++) hash = Math.imul(hash ^ game.charCodeAt(k), FNV_PRIME);
  return hash >>> 0;
}

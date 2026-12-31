// "Famous ones you missed": what a reveal shows of the entities nobody named.
import { type EntityId, type NamedEntity, recognisableAlias } from "@initle/core";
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
 * Candidates read per place listed. In production up to a third of the well-known entities under some initials fit
 * them only by a nickname, a foreign form or an acronym (S: 728 of 2,323), so 4 per place fills a list all but always.
 */
const CANDIDATES_PER_PLACE = 4;

/** A missed entity a reveal may list, by its recognisable alias, with its place by views and in the game's draw. */
type Candidate = { entity: NamedEntity; fame: number; draw: number | null };

/**
 * The entities with an alias under the place's initials that its game didn't name, nor would have by an entry it made
 * (another entity spelt like one named), and that a player would recognise by an alias there (recognisableAlias): the
 * MISSED_BEST_KNOWN most viewed, then up to MISSED_SAMPLED other well-known ones drawn by the game, so a reveal read
 * again shows the same. Each part most viewed first; one D1 trip.
 */
export async function famousMissed(db: D1Database, place: EntryPlace, foundEntityIds: readonly EntityId[]): Promise<NamedEntity[]> {
  const pick = { bestKnown: MISSED_BEST_KNOWN * CANDIDATES_PER_PLACE, sampled: MISSED_SAMPLED * CANDIDATES_PER_PLACE, sampleSeed: seedOf(place.game) };
  const rows = await ENTITY_QUERIES.missedEntities(database(db), place.initials, foundEntityIds, pick);
  const candidates = findRecognisable(rows);
  const bestKnown = candidates.slice(0, MISSED_BEST_KNOWN);
  const sampled = drawSampled(candidates, bestKnown);
  return [...bestKnown, ...sampled].map((candidate) => candidate.entity);
}

/**
 * Each entity of the rows once, by its recognisable alias, in the rows' order (most viewed first); none that has none.
 * Chosen here, not in SQL: the choice reads the label's words as the names data splits them (accents, hyphens, dots).
 */
function findRecognisable(rows: readonly MissedAlias[]): Candidate[] {
  const aliasesByEntity = new Map<EntityId, { row: MissedAlias; aliases: [string, ...string[]] }>();
  for (const row of rows) {
    const entity = aliasesByEntity.get(row.entityId);
    if (entity) entity.aliases.push(row.alias);
    else aliasesByEntity.set(row.entityId, { row, aliases: [row.alias] });
  }
  const candidates: Candidate[] = [];
  for (const { row, aliases } of aliasesByEntity.values()) {
    const alias = recognisableAlias(row.label, aliases);
    if (alias !== null) candidates.push({ entity: { entityId: row.entityId, alias, entityClass: row.entityClass }, fame: row.fame, draw: row.draw });
  }
  return candidates;
}

/** The first MISSED_SAMPLED drawn candidates not already listed, most viewed first. */
function drawSampled(candidates: readonly Candidate[], listed: readonly Candidate[]): Candidate[] {
  const drawn = candidates.filter((candidate) => candidate.draw !== null && !listed.includes(candidate));
  const sampled = drawn.sort((a, b) => a.draw! - b.draw!).slice(0, MISSED_SAMPLED);
  return sampled.sort((a, b) => a.fame - b.fame);
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** A whole number the game's id decides (32-bit FNV-1a), different from game to game. */
function seedOf(game: string): number {
  let hash = FNV_OFFSET;
  for (let k = 0; k < game.length; k++) hash = Math.imul(hash ^ game.charCodeAt(k), FNV_PRIME);
  return hash >>> 0;
}

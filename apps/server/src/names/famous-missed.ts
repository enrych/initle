// "Famous ones you missed": what a reveal shows of the entities nobody named.
import { type EntityId, type NamedEntity, recognisableAlias } from "@initle/core";
import { database } from "@initle/db/d1";
import { ENTITY_QUERIES, type MissedAlias } from "./entity-queries";
import type { EntryPlace } from "./entry-receipt";

/** The most missed entities a reveal lists for being what players find most under the initials: names they would know. */
export const MISSED_MOST_PLAYED_MAX = 5;
/** The missed entities a reveal lists before the drawn ones: the most found by players, then the best known to fill. */
export const MISSED_KNOWN = 7;
/** Other well-known missed entities a reveal lists, drawn per game: so players still discover new names. */
export const MISSED_SAMPLED = 3;
/** The most entities a reveal lists as missed: enough to recognise a few, short enough to read. */
export const FAMOUS_MISSED_MAX = MISSED_KNOWN + MISSED_SAMPLED;
/**
 * Candidates read per place listed. In production up to a third of the well-known entities under some initials fit
 * them only by a nickname, a foreign form or an acronym (S: 728 of 2,323), so 4 per place fills a list all but always.
 */
const CANDIDATES_PER_PLACE = 4;

/**
 * A missed entity a reveal may list, by its recognisable alias: its place by views, how often players found it by its
 * aliases under the initials, and its place in the game's draw.
 */
type Candidate = { entity: NamedEntity; fame: number; playCount: number; draw: number | null };

/**
 * The entities with an alias under the place's initials that its game didn't name, nor would have by an entry it made
 * (another entity spelt like one named), and that a player would recognise by an alias there (recognisableAlias): up to
 * MISSED_MOST_PLAYED_MAX most found by players, then the most viewed to make MISSED_KNOWN, then up to MISSED_SAMPLED other
 * well-known ones drawn by the game, so a reveal read again shows the same. One D1 trip.
 */
export async function famousMissed(db: D1Database, place: EntryPlace, foundEntityIds: readonly EntityId[]): Promise<NamedEntity[]> {
  const pick = { mostPlayed: MISSED_MOST_PLAYED_MAX * CANDIDATES_PER_PLACE, bestKnown: MISSED_KNOWN * CANDIDATES_PER_PLACE, sampled: MISSED_SAMPLED * CANDIDATES_PER_PLACE, sampleSeed: seedOf(place.game) };
  const rows = await ENTITY_QUERIES.missedEntities(database(db), place.initials, foundEntityIds, pick);
  const candidates = findRecognisable(rows);
  const mostPlayed = pickMostPlayed(candidates);
  const bestKnown = pickBestKnown(candidates, mostPlayed);
  const sampled = drawSampled(candidates, [...mostPlayed, ...bestKnown]);
  return [...mostPlayed, ...bestKnown, ...sampled].map((candidate) => candidate.entity);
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
    if (alias !== null) candidates.push({ entity: { entityId: row.entityId, alias, entityClass: row.entityClass }, fame: row.fame, playCount: row.playCount, draw: row.draw });
  }
  return candidates;
}

/** Up to MISSED_MOST_PLAYED_MAX candidates players found, most found first, then best known: as the query ranks them. */
function pickMostPlayed(candidates: readonly Candidate[]): Candidate[] {
  const found = candidates.filter((candidate) => candidate.playCount > 0);
  return found.sort((a, b) => b.playCount - a.playCount || a.fame - b.fame).slice(0, MISSED_MOST_PLAYED_MAX);
}

/** The best-known candidates not already listed, most viewed first, to make MISSED_KNOWN with them. */
function pickBestKnown(candidates: readonly Candidate[], listed: readonly Candidate[]): Candidate[] {
  return candidates.filter((candidate) => !listed.includes(candidate)).slice(0, MISSED_KNOWN - listed.length);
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

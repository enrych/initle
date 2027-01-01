// The dev seed's entities, read before a game's clock starts, so a spec can type names that fit the initials it is
// dealt. Read from the default Worker, which serves the games: no spec changes its entities or settings.
import { type DifficultyLevel, canBeTypo, correctionOf, recognisableAlias, spellingsOf } from "@initle/core";
import { queryDatabase } from "./database";

/**
 * How many well-known entities have an alias under the initials `i`, by the settings, as the server's draw
 * (apps/server/src/names/entity-queries.ts) counts them.
 */
const WELL_KNOWN_UNDER =
  "(SELECT COUNT(DISTINCT a.entity_id) FROM live_entity_aliases a JOIN entities e ON e.id = a.entity_id " +
  "WHERE a.initials_id = i.id AND e.wikipedia_views >= (SELECT CAST(value AS INTEGER) FROM settings WHERE name = 'well_known_min_views'))";

/** Initials a draw may deal at some level: enough well-known entities for the lowest (the levels run on from one another). */
const PLAYABLE_INITIALS_IDS = `SELECT i.id FROM initials i WHERE ${WELL_KNOWN_UNDER} >= (SELECT MIN(CAST(value AS INTEGER)) FROM settings WHERE name LIKE 'level_%_min_well_known')`;

/** Whether a draw may deal `initials` in the dev seed. */
export async function isPlayable(initials: string): Promise<boolean> {
  const rows = await queryDatabase("default", `SELECT 1 FROM initials WHERE initials = ? AND id IN (${PLAYABLE_INITIALS_IDS})`, [initials]);
  return rows.length > 0;
}

/** Whether a draw at `level` may deal `initials` in the dev seed: their well-known entities within its range, by the settings. */
export async function isAtLevel(initials: string, level: DifficultyLevel): Promise<boolean> {
  const bound = "(SELECT value ->> '$' FROM settings WHERE name = ?)";
  const rows = await queryDatabase("default", `SELECT 1 FROM initials i WHERE i.initials = ? AND ${WELL_KNOWN_UNDER} BETWEEN ${bound} AND IFNULL(${bound}, ${WELL_KNOWN_UNDER})`, [
    initials,
    `level_${level}_min_well_known`,
    `level_${level}_max_well_known`,
  ]);
  return rows.length > 0;
}

/** An alias under playable initials in the dev seed, with its entity. `views`: null for an entity added by hand. */
export type SeededAlias = { initials: string; alias_id: number; alias: string; match_key: string; entity_id: number; label: string; entity_class: string; views: number | null };

/** Every live alias under the playable initials in the dev seed, with its entity. */
export async function readPlayableAliases(): Promise<SeededAlias[]> {
  const rows = await queryDatabase(
    "default",
    "SELECT i.initials, a.id AS alias_id, a.alias, a.match_key, a.entity_id, e.label, c.name AS entity_class, e.wikipedia_views AS views " +
      "FROM live_entity_aliases a JOIN initials i ON i.id = a.initials_id JOIN entities e ON e.id = a.entity_id JOIN entity_classes c ON c.id = e.class_id " +
      `WHERE a.initials_id IN (${PLAYABLE_INITIALS_IDS})`,
  );
  return rows as SeededAlias[];
}

/** Most viewed first, as the server ranks them; entities added by hand last. */
const byViews = (a: SeededAlias, b: SeededAlias) => (b.views ?? -1) - (a.views ?? -1);

/**
 * Labels for `initials` that are typed as shown and count as their own entity (the best known that has that alias),
 * most viewed first.
 */
export function labelsTypedAsShown(aliases: SeededAlias[], initials: string): string[] {
  const underInitials = aliases.filter((alias) => alias.initials === initials);
  const typedAsShown = underInitials.filter((alias) => isCountedAsItself(alias, underInitials)).sort(byViews);
  return [...new Set(typedAsShown.map((alias) => alias.label))];
}

/**
 * For `initials`: an entity to find, typed first with one letter too many (a slip the server corrects to it alone),
 * and the best-known other entity's alias, which the reveal lists first once that one is found. Picked by the
 * server's own rules (apps/server/src/names, core's typo.ts): not every label's slip is corrected ("Dune" is too
 * short, "Australiaa" is as near to "Australias").
 */
export function pickNames(aliases: SeededAlias[], initials: string) {
  const underInitials = aliases.filter((alias) => alias.initials === initials);
  const toFind = underInitials
    .filter((alias) => alias.views !== null)
    .sort(byViews)
    .find((alias) => isCorrectedFromSlip(alias, underInitials));
  if (!toFind) throw new Error(`No entity under ${initials} whose slip the server corrects`);
  return {
    toFind: toFind.label,
    toFindClass: toFind.entity_class,
    misspelt: toFind.label + slipLetter(toFind),
    bestKnownOther: bestKnownOtherThan(toFind, underInitials),
  };
}

/** A letter typed twice at the end of a label: the slip the test makes. */
const slipLetter = (alias: SeededAlias) => alias.match_key.at(-1)!;

/**
 * Whether `alias` is its entity's label typed as shown, and that typed counts as this entity and is answered with the
 * label itself (no other way of writing it under these initials).
 */
function isCountedAsItself(alias: SeededAlias, underInitials: SeededAlias[]): boolean {
  if (alias.alias !== alias.label || !spellingsOf(alias.label).some((spelling) => spelling.initials === alias.initials)) return false;
  const named = underInitials.filter((other) => other.match_key === alias.match_key);
  if (named.some((other) => other.entity_id === alias.entity_id && other.alias !== alias.alias)) return false;
  const [best] = named.sort((a, b) => byViews(a, b) || a.entity_id - b.entity_id);
  return best!.entity_id === alias.entity_id;
}

/** Whether the label typed with one letter too many names nothing and is corrected to this entity alone. */
function isCorrectedFromSlip(alias: SeededAlias, underInitials: SeededAlias[]): boolean {
  if (!isCountedAsItself(alias, underInitials)) return false;
  const slipKey = alias.match_key + slipLetter(alias);
  if (!canBeTypo(slipKey) || underInitials.some((other) => other.match_key === slipKey)) return false;
  const candidates = underInitials.map((other) => ({ matchKey: other.match_key, wikipediaViews: other.views }));
  return correctionOf(slipKey, candidates)?.matchKey === alias.match_key;
}

/**
 * The best-known alias the reveal lists as missed once `found` is found (first, unless players found others there):
 * of the other entities (most viewed first, ties to the higher id) not named by any of `found`'s aliases, the first a
 * player would recognise, by its recognisable alias there.
 */
function bestKnownOtherThan(found: SeededAlias, underInitials: SeededAlias[]): string {
  const foundKeys = new Set(underInitials.filter((alias) => alias.entity_id === found.entity_id).map((alias) => alias.match_key));
  const namedLikeFound = new Set(underInitials.filter((alias) => foundKeys.has(alias.match_key)).map((alias) => alias.entity_id));
  const others = underInitials.filter((alias) => alias.views !== null && !namedLikeFound.has(alias.entity_id));
  const byFame = [...new Set(others.sort((a, b) => byViews(a, b) || b.entity_id - a.entity_id).map((alias) => alias.entity_id))];
  for (const entityId of byFame) {
    const itsAliases = others.filter((alias) => alias.entity_id === entityId).sort((a, b) => a.alias_id - b.alias_id);
    const shown = recognisableAlias(itsAliases[0]!.label, itsAliases.map((alias) => alias.alias) as [string, ...string[]]);
    if (shown !== null) return shown;
  }
  throw new Error(`No other recognisable entity under ${found.initials}`);
}

/** Letters no alias is spelt with. */
export const NOT_A_NAME = "Zq Xvkjqwzp";

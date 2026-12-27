// The dev seed's names, read before a game's clock starts, so a spec can type names that fit the initials it is dealt.
// Read from the default Worker, which serves the games: no spec changes its names or playable initials.
import { matchKey, spellingsOf } from "@initle/core";
import { canBeMisspelt, nearCertainSpelling } from "../../apps/server/src/names/misspelling";
import { queryDatabase } from "./database";

/** How many of each playable initials' best-known names are read: enough to hold several typed as they are shown. */
const NAMES_READ_PER_INITIALS = 30;

export type SeededName = { initials: string; name_id: number; name: string };

/** The best-known names for every playable initials in the dev seed, most famous first. */
export async function readPlayableNames(): Promise<SeededName[]> {
  const rows = await queryDatabase(
    "default",
    "SELECT initials, name_id, name FROM (" +
      "SELECT s.initials, n.id AS name_id, n.name, ROW_NUMBER() OVER (PARTITION BY s.initials ORDER BY n.fame DESC, n.id) AS place " +
      "FROM (SELECT DISTINCT initials, name_id FROM name_spellings WHERE initials IN (SELECT initials FROM playable_initials)) s " +
      `JOIN names n ON n.id = s.name_id) WHERE place <= ${NAMES_READ_PER_INITIALS} ORDER BY initials, place`,
  );
  return rows as SeededName[];
}

/** The names for `initials` that fit them as they are shown, most famous first: each one typed as shown counts. */
export function namesTypedAsShown(names: SeededName[], initials: string): SeededName[] {
  return names.filter((name) => name.initials === initials && spellingsOf(name.name).some((spelling) => spelling.initials === initials));
}

/** A spelling under playable initials in the dev seed, with the name it spells. */
export type SeededSpelling = { initials: string; match_key: string; name_id: number; name: string; spelling_fame: number; name_fame: number; is_well_known: number };

/** Every spelling under the playable initials in the dev seed, with its fame and whether it is well known. */
export async function readPlayableSpellings(): Promise<SeededSpelling[]> {
  const rows = await queryDatabase(
    "default",
    "SELECT s.initials, s.match_key, s.name_id, n.name, s.fame AS spelling_fame, n.fame AS name_fame, " +
      "s.fame >= (SELECT well_known_fame FROM name_settings) AS is_well_known " +
      "FROM name_spellings s JOIN names n ON n.id = s.name_id WHERE s.initials IN (SELECT initials FROM playable_initials)",
  );
  return rows as SeededSpelling[];
}

/**
 * For `initials`: a name to find, typed first with one letter too many (a slip the server corrects to it alone), and
 * the best-known other name, which the reveal lists first once that one is found. Picked by the server's own rules
 * (apps/server/src/names): not every name's slip is corrected ("Dune" is too short, "Australiaa" is as near to
 * "Australias"), and the reveal ranks well-known spellings by their fame.
 */
export function pickNames(spellings: SeededSpelling[], initials: string) {
  const underInitials = spellings.filter((spelling) => spelling.initials === initials);
  const wellKnown = underInitials.filter((spelling) => spelling.is_well_known).sort((a, b) => b.spelling_fame - a.spelling_fame || a.name_id - b.name_id);
  const wellKnownKeys = wellKnown.map((spelling) => spelling.match_key);
  const toFind = wellKnown.find((spelling) => isCorrectedFromSlip(spelling, underInitials, wellKnownKeys));
  if (!toFind) throw new Error(`No name under ${initials} whose slip the server corrects`);
  const bestKnownOther = wellKnown.find((spelling) => spelling.name_id !== toFind.name_id)!;
  return { toFind: toFind.name, misspelt: toFind.name + slipLetter(toFind), bestKnownOther: bestKnownOther.name };
}

/** A letter typed twice at the end of a name: the slip the test makes. */
const slipLetter = (spelling: SeededSpelling) => spelling.match_key.at(-1)!;

/**
 * Whether `spelling` is how its name is written and the name it counts as, and the name typed with one letter too many
 * spells nothing and is corrected to it alone.
 */
function isCorrectedFromSlip(spelling: SeededSpelling, underInitials: SeededSpelling[], wellKnownKeys: string[]): boolean {
  if (matchKey(spelling.name) !== spelling.match_key) return false;
  const spelt = underInitials.filter((other) => other.match_key === spelling.match_key).sort((a, b) => b.name_fame - a.name_fame || a.name_id - b.name_id);
  if (spelt[0]!.name_id !== spelling.name_id) return false;
  const slipKey = spelling.match_key + slipLetter(spelling);
  if (underInitials.some((other) => other.match_key === slipKey)) return false;
  return canBeMisspelt(slipKey) && nearCertainSpelling(slipKey, wellKnownKeys) === spelling.match_key;
}

/** Letters no name is spelt with. */
export const NOT_A_NAME = "Zq Xvkjqwzp";

// The dev seed's names, read before a game's clock starts, so a spec can type names that fit the initials it is dealt.
// Read from the default Worker, which serves the games: no spec changes its names or playable initials.
import { spellingsOf } from "@initle/core";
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

// What the names seed holds, for suites that type names: read before a game's clock starts.
import { spellingsOf } from "@initle/core";
import { querySeededDatabase } from "./database";

/** How many of each playable initials' best-known names are read: enough to hold one typed as it is shown. */
const NAMES_READ_PER_INITIALS = 30;

type SeededName = { initials: string; name_id: number; name: string };

/** Letters no name is spelt with. */
export const NOT_A_NAME = "Zq Xvkjqwzp";

/** The best-known names for every playable initials in the dev seed, most famous first. */
export async function readPlayableNames(): Promise<SeededName[]> {
  const rows = await querySeededDatabase(
    "SELECT initials, name_id, name FROM (" +
      "SELECT s.initials, n.id AS name_id, n.name, ROW_NUMBER() OVER (PARTITION BY s.initials ORDER BY n.fame DESC, n.id) AS place " +
      "FROM (SELECT DISTINCT initials, name_id FROM name_spellings WHERE initials IN (SELECT initials FROM playable_initials)) s " +
      `JOIN names n ON n.id = s.name_id) WHERE place <= ${NAMES_READ_PER_INITIALS} ORDER BY initials, place`,
  );
  return rows as SeededName[];
}

/** A name to type for `initials` (one that fits them as it is shown), and the best-known other name for them. */
export function pickNames(names: SeededName[], initials: string) {
  const ranked = names.filter((name) => name.initials === initials);
  const toFind = ranked.find((name) => spellingsOf(name.name).some((spelling) => spelling.initials === initials))!;
  const bestKnownOther = ranked.find((name) => name.name_id !== toFind.name_id)!;
  return { toFind: toFind.name, bestKnownOther: bestKnownOther.name };
}

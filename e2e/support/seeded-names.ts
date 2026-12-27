// The dev seed's names, read before a game's clock starts, so a spec can type names that fit the initials it is dealt.
import { spellingsOf } from "@initle/core";
import { querySeededDatabase } from "./database";

/** How many of each playable initials' best-known names are read: enough to hold several typed as they are shown. */
const NAMES_READ_PER_INITIALS = 30;

export type SeededName = { initials: string; name_id: number; name: string };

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

/** The names for `initials` that fit them as they are shown, most famous first: each one typed as shown counts. */
export function namesTypedAsShown(names: SeededName[], initials: string): SeededName[] {
  return names.filter((name) => name.initials === initials && spellingsOf(name.name).some((spelling) => spelling.initials === initials));
}

/** A name to type for `initials` (one that fits them as it is shown), and the best-known other name for them. */
export function pickNames(names: SeededName[], initials: string) {
  const toFind = namesTypedAsShown(names, initials)[0]!;
  const bestKnownOther = names.find((name) => name.initials === initials && name.name_id !== toFind.name_id)!;
  return { toFind: toFind.name, bestKnownOther: bestKnownOther.name };
}

/** Letters no name is spelt with. */
export const NOT_A_NAME = "Zq Xvkjqwzp";

/** `name` one letter too long, a slip the server corrects: its last letter doubled, as a doubled "." or "!" would be ignored. */
export const misspell = (name: string): string => name.replace(/(\p{L})(?!.*\p{L})/u, "$1$1");

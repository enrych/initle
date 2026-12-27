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

/** The server corrects no name shorter than this (apps/server/src/names/misspelling.ts): one slip off is as often another name. */
const CORRECTED_MIN_LETTERS = 5;

/**
 * A name to type for `initials` (one that fits them as it is shown, long enough to be corrected when misspelt), and
 * the best-known other name for them.
 */
export function pickNames(names: SeededName[], initials: string) {
  const toFind = namesTypedAsShown(names, initials).find((name) => name.name.replace(/\P{L}/gu, "").length >= CORRECTED_MIN_LETTERS)!;
  const bestKnownOther = names.find((name) => name.initials === initials && name.name_id !== toFind.name_id)!;
  return { toFind: toFind.name, bestKnownOther: bestKnownOther.name };
}

/** Letters no name is spelt with. */
export const NOT_A_NAME = "Zq Xvkjqwzp";

/**
 * `name` with two neighbouring letters swapped near its middle, a slip the server corrects. Not a letter added at the
 * end: that is one slip from the name's plural or adjective too ("Australiaa"), a tie the server never corrects.
 */
export function misspell(name: string): string {
  const at = name.split("").findIndex((letter, i) => i >= name.length / 2 && /\p{L}/u.test(letter) && /\p{L}/u.test(name[i + 1] ?? "") && letter !== name[i + 1]);
  return name.slice(0, at) + name[at + 1] + name[at] + name.slice(at + 2);
}

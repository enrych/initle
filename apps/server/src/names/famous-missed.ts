// "Famous names you missed": what a reveal shows of the names nobody typed.
import type { IndexedName, NameId } from "@initle/core";
import { database } from "@initle/db/d1";
import { NAMES_INDEX } from "./index-queries";

/** The most names a reveal lists as missed: enough to recognise a few, short enough to read. */
export const FAMOUS_MISSED_MAX = 10;

/**
 * The well-known names that fit `initials` and aren't spelt like any of `foundNameIds`, most famous first, at most
 * FAMOUS_MISSED_MAX, names written alike once. Only well-known ones (the owner's bar): a name few have heard of is no
 * miss to point out.
 */
export async function famousMissed(db: D1Database, initials: string, foundNameIds: readonly NameId[]): Promise<IndexedName[]> {
  return NAMES_INDEX.mostFamousWellKnown(database(db), initials, foundNameIds, FAMOUS_MISSED_MAX);
}

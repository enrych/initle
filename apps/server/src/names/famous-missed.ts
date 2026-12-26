// "Famous names you missed": what a reveal shows of the names nobody typed.
import type { IndexedName, NameId } from "@initle/core";
import { database } from "@initle/db/d1";
import { NAMES_INDEX } from "./index-queries";

/** The best-known names that fit `initials` and aren't among `foundNameIds`, most famous first, at most `limit`. */
export async function famousMissed(db: D1Database, initials: string, foundNameIds: readonly NameId[], limit: number): Promise<IndexedName[]> {
  return NAMES_INDEX.mostFamous(database(db), initials, foundNameIds, limit);
}

// A name's details, opened from a reveal to learn what it is: read only when a player asks, never with the reveal.
import type { NameDetails } from "@initle/core";
import { database } from "@initle/db/d1";
import { NAMES_INDEX } from "./index-queries";

/** The most other names a name's details list: the best known, enough to recognise it by. */
export const OTHER_NAMES_MAX = 10;

/** The details of the name `nameId`, or null when the index has no such name. */
export async function loadNameDetails(db: D1Database, nameId: number): Promise<NameDetails | null> {
  const orm = database(db);
  const [[about], otherNames] = await orm.batch([NAMES_INDEX.nameAbout(orm, nameId), NAMES_INDEX.otherNamesOf(orm, nameId, OTHER_NAMES_MAX)]);
  if (!about) return null;
  return { ...about, otherNames: otherNames.map((row) => row.spelling) };
}

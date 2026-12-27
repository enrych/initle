// "Your names": what a reveal shows of the names a game found, when the game keeps only what was typed for them.
import { type IndexedName, type NameId, matchKey } from "@initle/core";
import { database } from "@initle/db/d1";
import { NAMES_INDEX } from "./index-queries";

/** A name a game found, and the text it was found by (null on finds made before that was kept). */
export type TypedFind = { nameId: NameId; text: string | null };

/**
 * The names `finds` found under `initials`, in their order, each spelt as the text it was found by matched in the
 * index ("Saint Augustine" for Augustine of Hippo), and as its own name when no spelling did.
 */
export async function spellNamesFound(db: D1Database, initials: string, finds: readonly TypedFind[]): Promise<(IndexedName & TypedFind)[]> {
  if (finds.length === 0) return [];
  const keyed = finds.map((find) => ({ ...find, matchKey: find.text === null ? null : matchKey(find.text) }));
  return NAMES_INDEX.namesFound(database(db), initials, keyed);
}

// How often players find an entity by each alias (entity_aliases.play_count), in the modes that keep no game in D1:
// Solo and rooms. The Daily counts in the same write as its answer (daily.ts).
import { database } from "@initle/db/d1";
import { logFailure } from "../platform/log";
import { ENTITY_QUERIES } from "./entity-queries";
import type { BackgroundWork } from "./typo-candidates";

/**
 * Counts a game's find by `aliasId` on `background`, once the player is answered: a count that fails is logged and
 * lost, never the player's find.
 */
export function countFindLater(db: D1Database, aliasId: number, background: BackgroundWork): void {
  background.waitUntil(ENTITY_QUERIES.addFind(database(db), aliasId).catch((e: unknown) => logFailure("Counting a find failed", e)));
}

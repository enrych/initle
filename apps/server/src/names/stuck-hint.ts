// The hint a player with nothing counted is shown a while into a round (#351): the kinds of names that fit its
// initials, from their best answers, never a name. A round's start says only when it is due, from the settings; the
// page asks for the classes then (#359), as reading them costs every alias under the initials and most players never
// get stuck. An isolate keeps each initials' classes: every player of a Daily asks for the same initials.
import { MINUTE_MS, type PhaseClock, SECOND_MS, type StuckHint } from "@initle/core";
import type { Database } from "@initle/db/d1";
import { TtlCache } from "../platform/ttl-cache";
import { ENTITY_QUERIES } from "./entity-queries";
import { loadGameSettings } from "./game-settings";

/** The best answers a hint's classes are read from: those a player is likeliest to know. */
export const STUCK_HINT_BEST_ANSWERS = 10;
/** The most classes a hint names: "films, people or brands". */
export const STUCK_HINT_CLASSES = 3;
/** How long an isolate keeps an initials' classes: play counts move the best answers slowly. */
const STUCK_HINT_TTL_MS = 30 * MINUTE_MS;
/** Initials kept at once: a few words each. */
const STUCK_HINT_MAX_INITIALS = 1_000;

const classesByInitials = new TtlCache<string, string[]>({ ttlMs: STUCK_HINT_TTL_MS, maxEntries: STUCK_HINT_MAX_INITIALS });

/**
 * How much of a round lasting `roundLengthMs` on the game's `clock` is left when its hint is due: the delay setting runs
 * on that clock too, so the test time scale speeds both up alike.
 */
export async function loadStuckHintShownWithMsLeft(orm: Database, roundLengthMs: number, clock: PhaseClock): Promise<number> {
  const settings = await loadGameSettings(orm);
  return roundLengthMs - clock.length(settings.stuck_hint_delay_seconds * SECOND_MS);
}

/** The hint of a round under `initials`. */
export async function loadStuckHint(orm: Database, initials: string): Promise<StuckHint> {
  const entityClasses = await classesByInitials.getOrLoad(initials, async () => {
    const rows = await ENTITY_QUERIES.bestAnswerClasses(orm, initials, { bestAnswers: STUCK_HINT_BEST_ANSWERS, classes: STUCK_HINT_CLASSES });
    return rows.map((row) => row.entityClass);
  });
  return { entityClasses };
}

/** Forget every initials' classes: the next hint reads them again. For tests that change the names data. */
export function forgetStuckHints(): void {
  classesByInitials.clear();
}

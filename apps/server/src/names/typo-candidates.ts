// What a typo under some initials may have been meant as, kept per isolate: a round's misses rank the initials'
// spellings in memory instead of reading D1 each time. A round's start loads them in the background; a miss before
// they are held waits for that load a short while at most, and past that is answered without them.
import { MINUTE_MS } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { logFailure } from "../platform/log";
import { TimeoutError, withTimeout } from "../platform/timeout";
import { TtlCache } from "../platform/ttl-cache";
import { ENTITY_QUERIES, type LabelledTypoCandidate } from "./entity-queries";
import { loadEntrySettings } from "./game-settings";

/**
 * Where work the answer doesn't wait for runs: a request's ExecutionContext, which keeps the Worker alive until it is
 * done, or a Durable Object's state.
 */
export type BackgroundWork = Pick<ExecutionContext, "waitUntil">;

/**
 * How long an isolate keeps an initials' spellings. Aliases change only when names are published or added by hand, and
 * a change reaches suggestions within this time; an entry is accepted only off live aliases, whatever was suggested.
 */
export const TYPO_CANDIDATES_TTL_MS = 30 * MINUTE_MS;
/** Initials kept at once: a busy isolate's rounds, most under initials with a few dozen well-known spellings. */
const TYPO_CANDIDATES_MAX_INITIALS = 1_000;
/**
 * Spellings kept at once, across initials: about 160 bytes each, so some 32 MB of an isolate's 128 MB. The most
 * crowded initials (a single letter) have about 3,000 well-known spellings.
 */
const TYPO_CANDIDATES_MAX_SPELLINGS = 200_000;

/**
 * How long a miss waits for its initials' spellings while they load: short enough that a player barely notices. Most
 * initials load well within it (FK: about 40 ms in production); a single letter's take 0.5-0.9 s, which is why a
 * round's start loads them first.
 */
export const TYPO_CANDIDATES_WAIT_MS = 500;

const candidatesByInitials = new TtlCache<string, LabelledTypoCandidate[]>({
  ttlMs: TYPO_CANDIDATES_TTL_MS,
  maxEntries: TYPO_CANDIDATES_MAX_INITIALS,
  weight: { of: (candidates) => candidates.length, max: TYPO_CANDIDATES_MAX_SPELLINGS },
});

/**
 * The spellings under `initials`: held, or loaded within TYPO_CANDIDATES_WAIT_MS (a load under way is joined, else one
 * is started on `background`). Null when the load fails or takes longer; it runs on for the misses after.
 */
export async function typoCandidatesWithin(orm: Database, initials: string, background: BackgroundWork): Promise<LabelledTypoCandidate[] | null> {
  const held = candidatesByInitials.get(initials);
  if (held !== undefined) return held;
  try {
    return await withTimeout(joinOrStartLoad(orm, initials, background), TYPO_CANDIDATES_WAIT_MS, "Loading typo candidates");
  } catch (e) {
    if (!(e instanceof TimeoutError)) throw e;
    return null;
  }
}

/**
 * Load the spellings under a round's `initials` on `background` as it starts, so its first miss finds them: only when
 * typo suggestions are on, and this isolate neither holds nor is loading them.
 */
export function warmTypoCandidates(db: D1Database, initials: string, background: BackgroundWork): void {
  if (candidatesByInitials.get(initials) !== undefined || candidatesByInitials.isLoading(initials)) return;
  background.waitUntil(loadTypoCandidatesIfEnabled(database(db), initials));
}

/** Forget every initials' spellings: the next miss loads them again. For tests that change the names data. */
export function forgetTypoCandidates(): void {
  candidatesByInitials.clear();
}

async function loadTypoCandidatesIfEnabled(orm: Database, initials: string): Promise<void> {
  try {
    if ((await loadEntrySettings(orm)).typo_suggestions_enabled) await loadTypoCandidates(orm, initials);
  } catch (e) {
    logFailure("Warming typo candidates failed", e);
  }
}

/** The load of the spellings under way, or a new one started on `background`, which keeps it running past the answer. */
function joinOrStartLoad(orm: Database, initials: string, background: BackgroundWork): Promise<LabelledTypoCandidate[] | null> {
  const isUnderWay = candidatesByInitials.isLoading(initials);
  const loading = loadTypoCandidates(orm, initials);
  if (!isUnderWay) background.waitUntil(loading);
  return loading;
}

/** Concurrent loads of one initials share one read; a failed one is null and not kept, so a later miss tries again. */
async function loadTypoCandidates(orm: Database, initials: string): Promise<LabelledTypoCandidate[] | null> {
  try {
    return await candidatesByInitials.getOrLoad(initials, () => ENTITY_QUERIES.typoCandidates(orm, initials));
  } catch (e) {
    logFailure("Loading typo candidates failed", e);
    return null;
  }
}

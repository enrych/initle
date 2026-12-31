// What a typo under some initials may have been meant as, kept per isolate: a round's misses rank the initials'
// spellings in memory instead of reading D1 each time.
import { MINUTE_MS } from "@initle/core";
import type { Database } from "@initle/db/d1";
import { TtlCache } from "../platform/ttl-cache";
import { ENTITY_QUERIES, type LabelledTypoCandidate } from "./entity-queries";

/**
 * How long an isolate keeps an initials' spellings. Aliases change only when names are published or added by hand, and
 * a change reaches suggestions within this time; an entry is accepted only off live aliases, whatever was suggested.
 */
export const TYPO_CANDIDATES_TTL_MS = 30 * MINUTE_MS;
/** Initials kept at once: a busy isolate's rounds, most under initials with a few hundred spellings. */
const TYPO_CANDIDATES_MAX_INITIALS = 1_000;
/**
 * Spellings kept at once, across initials: about 160 bytes each, so some 32 MB of an isolate's 128 MB. The most
 * crowded initials (a single letter) have about 100,000.
 */
const TYPO_CANDIDATES_MAX_SPELLINGS = 200_000;

const candidatesByInitials = new TtlCache<string, LabelledTypoCandidate[]>({
  ttlMs: TYPO_CANDIDATES_TTL_MS,
  maxEntries: TYPO_CANDIDATES_MAX_INITIALS,
  weight: { of: (candidates) => candidates.length, max: TYPO_CANDIDATES_MAX_SPELLINGS },
});

/** The spellings under `initials`, read once per isolate while fresh; concurrent misses share one read. */
export function typoCandidatesOf(orm: Database, initials: string): Promise<LabelledTypoCandidate[]> {
  return candidatesByInitials.getOrLoad(initials, () => ENTITY_QUERIES.typoCandidates(orm, initials));
}

/** Forget every initials' spellings: the next miss reads them again. For tests that change the names data. */
export function forgetTypoCandidates(): void {
  candidatesByInitials.clear();
}

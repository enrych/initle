// A batch: what build made, the owner reviews (and may edit by hand) and publish writes SQL from.
import { z } from "zod";
import { isKnownPack } from "./packs";
import { isSource } from "./source";
import { isImdbId } from "./title";

// D1's puzzle ids: '<pack>-<n>' (migration 0008).
const PUZZLE_ID = /^[a-z]{2,16}-[0-9]+$/;

const packId = z.string().refine(isKnownPack, "not a pack");
/** A title's keys: its Wikidata item, its IMDb id, or both (an IMDb id alone for a title Wikidata doesn't have). */
const source = z.string().refine(isSource, "not a 'wikidata:Q<n>' source").nullable();
const imdbId = z.string().refine(isImdbId, "not an IMDb id 'tt<n>'").optional();
const hasKey = (keys: { source: string | null; imdbId?: string }) => keys.source !== null || keys.imdbId !== undefined;
const NO_KEY = "needs a source or an imdbId";
const sitelinks = z.int().min(0);

const puzzleSchema = z.strictObject({
  pack: packId,
  answer: z.string(),
  hint: z.string(),
  about: z.string().nullable(),
  aliases: z.array(z.string()),
  source,
  imdbId,
  /** The title's popularity, by its pack's measure (Wikidata sitelinks, TMDB votes). */
  sitelinks,
  year: z.int().nullable(),
}).refine(hasKey, NO_KEY);

const rejectSchema = z
  .strictObject({ pack: packId, source, imdbId, label: z.string(), sitelinks, reason: z.string(), detail: z.string().nullable() })
  .refine(hasKey, NO_KEY);

const packSummarySchema = z.strictObject({
  threshold: z.int().min(1),
  limit: z.int().min(1).nullable(),
  /** New puzzles at each reported threshold, without the limit. */
  available: z.record(z.string(), z.int().min(0)),
  /** Items fetched (down to the cache's floor), and when. */
  fetched: z.int().min(0),
  fetchedAt: z.string(),
});

/** A puzzle D1 already has, matched to a fetched title (by source, else by answer): its popularity to set. */
const refreshSchema = z.strictObject({ pack: packId, id: z.string().regex(PUZZLE_ID), sitelinks });

const batchSchema = z.strictObject({
  name: z.string(),
  createdAt: z.string(),
  packs: z.record(packId, packSummarySchema),
  puzzles: z.array(puzzleSchema),
  rejects: z.array(rejectSchema),
  refresh: z.array(refreshSchema),
});

/** A puzzle ready for review and publishing. */
export type Puzzle = z.infer<typeof puzzleSchema>;
/** An item that didn't make a puzzle, and why. */
export type Reject = z.infer<typeof rejectSchema>;
export type PackSummary = z.infer<typeof packSummarySchema>;
export type Refresh = z.infer<typeof refreshSchema>;
export type Batch = z.infer<typeof batchSchema>;

/** The batch in `json`, or every way it isn't one (`origin` names where it came from). */
export function parseBatch(json: unknown, origin: string): Batch {
  const parsed = batchSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`${origin} isn't a batch:\n${problems.join("\n")}`);
}

export const ofPack = <T extends { pack: string }>(list: readonly T[], pack: string) => list.filter((x) => x.pack === pack);

export const countOfPack = (list: readonly { pack: string }[], pack: string) => ofPack(list, pack).length;

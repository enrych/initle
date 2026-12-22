// A title as every source adapter gives it: what build makes a puzzle from, whichever source it came from.
import { itemNumberOf } from "./wikidata";

export type Title = {
  /** "wikidata:Q42" (puzzles.source), when the title has a Wikidata item. */
  source: string | null;
  /** "tt0111161" (puzzles.imdb_id), when the source knows it. A title has a source, an IMDb id or both. */
  imdbId: string | null;
  /** The title as players know it: English or romanised. */
  label: string;
  /** How popular it is, by the pack's measure (Wikidata sitelinks, TMDB votes). */
  popularity: number;
  /** English description, if any. */
  description: string | null;
  year: number | null;
  /** The people the hint names (director, performer, author…). */
  creators: string[];
  /** Named when no creator can be: a TV network, a film's lead actors. */
  fallback: string[];
  /** Classes and forms (Wikidata ids) that choose the hint's noun. */
  types: string[];
};

/** A pack's titles, and when the oldest of them was fetched. */
export type LoadedTitles = { fetchedAt: string; titles: Title[] };

const IMDB_ID = /^tt[0-9]+$/;
/** An IMDb-only title's number starts here: past any Wikidata item's, so the two never share a puzzle id. */
const IMDB_NUMBER_BASE = 1_000_000_000_000;

export const isImdbId = (text: string) => IMDB_ID.test(text);

/**
 * The title's number in its puzzle id ('<pack>-<n>'): its Wikidata item's, else IMDB_NUMBER_BASE + its IMDb number.
 * Permanent, and the same on every run.
 */
export function titleNumber(keys: { source: string | null; imdbId?: string | null }): number {
  if (keys.source) return itemNumberOf(keys.source.slice(keys.source.indexOf(":") + 1));
  if (keys.imdbId) return IMDB_NUMBER_BASE + Number(keys.imdbId.slice("tt".length));
  throw new Error("A title needs a Wikidata item or an IMDb id.");
}

/** The one key a title goes by in a batch: its source, else its IMDb id ("imdb:tt42"). */
export function titleKey(keys: { source: string | null; imdbId?: string | null }): string {
  const [key] = keysOf(keys);
  if (!key) throw new Error("A title needs a Wikidata item or an IMDb id.");
  return key;
}

/** Most popular first; ties by title number, so the order is stable. */
export const byPopularity = (a: Title, b: Title) => b.popularity - a.popularity || titleNumber(a) - titleNumber(b);

/** Every key a title goes by: its source and its IMDb id, those it has. */
export function keysOf(keys: { source: string | null; imdbId?: string | null }): string[] {
  return [keys.source, keys.imdbId ? `imdb:${keys.imdbId}` : null].filter((key) => key !== null);
}

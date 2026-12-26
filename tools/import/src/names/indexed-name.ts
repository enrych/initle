// A name as the import writes it: the thing, its fame and every accepted spelling (its title and its alternate names).
import { spellingsOf, type NameSpelling } from "@initle/core";

/** A name to write; `wikidataId` is its Wikidata item's number (Q42 is 42). */
export type IndexedName = { wikidataId: number; name: string; fame: number; spellings: NameSpelling[] };

/** "Thriller (album)" → "Thriller": a Wikipedia title without the disambiguation in brackets at its end. */
export function displayNameOf(title: string): string {
  return title.replace(/_/g, " ").replace(/\s+\([^()]*\)$/, "").trim();
}

/**
 * The name with the spellings of its title and alternate names, each kept once; null when its own name is left out
 * (#135: a name with digits doesn't count, even if an alternate name has none).
 */
export function indexName(wikidataId: number, title: string, alternates: readonly string[], fame: number): IndexedName | null {
  const name = displayNameOf(title);
  const own = spellingsOf(name);
  if (!own.length) return null;
  const spellings = new Map(own.map((spelling) => [spellingId(spelling), spelling]));
  for (const alternate of alternates) for (const spelling of spellingsOf(displayNameOf(alternate))) if (!spellings.has(spellingId(spelling))) spellings.set(spellingId(spelling), spelling);
  return { wikidataId, name, fame, spellings: [...spellings.values()] };
}

const spellingId = (spelling: NameSpelling) => `${spelling.initials}:${spelling.matchKey}`;

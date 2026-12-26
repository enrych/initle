// A name as the import writes it: the thing, its fame and every accepted spelling (its title and its alternate names).
import { type NameSpelling, spellingsOf } from "@initle/core";

/** A name to write; `wikidataId` is its Wikidata item's number (Q42 is 42). */
export type IndexedName = { wikidataId: number; name: string; fame: number; spellings: NameSpelling[] };

/** What a name is made from: its article's title, its item's English label (null when it has none), its aliases. */
export type NameSource = { wikidataId: number; title: string; label: string | null; aliases: readonly string[]; fame: number };

const DISAMBIGUATION = /\s+\([^()]*\)$/;

/**
 * A Wikipedia title as shown: "Thriller (album)" → "Thriller". Brackets at its end are a disambiguation unless the
 * item's label has them too: "Don't You (Forget About Me)" is the song's name.
 */
export function displayNameOf(title: string, label: string | null): string {
  const text = title.replace(/_/g, " ").trim();
  if (label !== null && label.trim() === text) return text;
  return text.replace(DISAMBIGUATION, "");
}

/**
 * The name with the spellings of its title and alternate names, each kept once; null when its own name is left out
 * (a name with digits doesn't count, even if an alternate name has none).
 */
export function indexName(source: NameSource): IndexedName | null {
  const name = displayNameOf(source.title, source.label);
  const own = spellingsOf(name);
  if (!own.length) return null;
  const spellings = new Map(own.map((spelling) => [spellingId(spelling), spelling]));
  for (const alias of source.aliases) for (const spelling of spellingsOf(displayNameOf(alias, null))) if (!spellings.has(spellingId(spelling))) spellings.set(spellingId(spelling), spelling);
  return { wikidataId: source.wikidataId, name, fame: source.fame, spellings: [...spellings.values()] };
}

const spellingId = (spelling: NameSpelling) => `${spelling.initials}:${spelling.matchKey}`;

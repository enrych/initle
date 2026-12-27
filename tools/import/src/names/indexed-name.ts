// A name as the import writes it: the thing, its fame and every accepted spelling (its title and its alternate names),
// with the rules that decide which spellings count.
import { matchKey, type NameSpelling, spellingsOf } from "@initle/core";
import type { OrdinaryWords } from "./common-words";
import { endsWithLegalForm } from "./legal-forms";
import { type NameKind, PLACE_KINDS } from "./name-kinds";

/** A spelling to write, with the text it is read from ("Senator Amidala"), which the reveal shows. */
export type IndexedSpelling = NameSpelling & { spelling: string };

/**
 * What the reveal shows of a name besides its spellings: its article's short description, its
 * kind, a year (negative before the common era) and a country (ISO 3166-1 alpha-2); each null when unknown.
 */
export type NameDetails = { description: string | null; kind: NameKind; year: number | null; country: string | null };

/** A name to write; `wikidataId` is its Wikidata item's number (Q42 is 42). */
export type IndexedName = { wikidataId: number; name: string; details: NameDetails; fame: number; spellings: IndexedSpelling[] };

/**
 * What a name is made from: its article's title, its details, its item's English label (null when it has none), its
 * alternate names (alias redirects and Wikidata's aliases), its most viewed redirect (null when it has none), and its
 * fame.
 */
export type NameSource = {
  wikidataId: number;
  title: string;
  details: NameDetails;
  label: string | null;
  aliases: readonly string[];
  mainRedirect: string | null;
  fame: number;
};

/** What decides a name's spellings beyond its own: the common words and spellings denied by name ("Bulliam"). */
export type SpellingRules = { words: OrdinaryWords; denied: ReadonlyMap<number, ReadonlySet<string>> };

/** The spellings each rule left out or let through, by match key, for review.md. */
export type SpellingVerdicts = {
  blocked: string[];
  keptForFame: string[];
  commonAliases: string[];
  shortAliases: string[];
  legalForms: string[];
  denied: string[];
  placeShortNames: string[];
};

/** A name as shown, what is written of it (null when no spelling is left), and the rules' verdicts on its spellings. */
export type IndexedResult = { name: string; kept: IndexedName | null; verdicts: SpellingVerdicts };

const DISAMBIGUATION = /\s+\([^()]*\)$/;
// An alias this short ("MS", "co") is an abbreviation shared by too many things to name one, unless it is the name.
const SHORT_ALIAS_LETTERS = 3;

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
 * The name with the spellings of its title, of a place's short name ("Yonkers" of "Yonkers, New York") and of the
 * alternate names the rules let through, each kept once; null
 * when its own name is left out (a name with digits doesn't count, even if an alternate name has none).
 */
export function indexName(source: NameSource, rules: SpellingRules): IndexedResult | null {
  const verdicts: SpellingVerdicts = { blocked: [], keptForFame: [], commonAliases: [], shortAliases: [], legalForms: [], denied: [], placeShortNames: [] };
  const name = displayNameOf(source.title, source.label);
  const own = writtenSpellingsOf(name);
  if (!own.length) return null;
  const shortName = shortPlaceNameOf(name, source.details.kind);
  const withShortName = shortName ? unique([...own, ...writtenSpellingsOf(shortName)]) : own;
  const withAliases = addAliases(withShortName, source, rules.words, verdicts);
  const allowed = withoutDenied(withAliases, rules.denied.get(source.wikidataId), verdicts);
  const spellings = allowed.filter((spelling) => (spelling.spelling === shortName && isWordAName(spelling, rules.words)) || beatsTheWord(spelling, source, rules.words, verdicts));
  if (shortName && spellings.some((spelling) => spelling.spelling === shortName)) verdicts.placeShortNames.push(shortName);
  return { name, kept: spellings.length ? { wikidataId: source.wikidataId, name, details: source.details, fame: source.fame, spellings } : null, verdicts };
}

/**
 * The own spellings, then each alias's. An alias is left out when it ends in a company's legal form ("Spotify AB"),
 * when it is short and isn't the name's title or main
 * redirect, or when it is a common word and isn't the name's own title: "Punter" isn't Ricky Ponting's. A title with
 * a disambiguation is the article's own name ("Apple (company)" names Apple Inc. "Apple"), and so is a word whose
 * own article is the name ("Yonkers" leads to Yonkers, New York).
 */
function addAliases(own: readonly IndexedSpelling[], source: NameSource, words: OrdinaryWords, verdicts: SpellingVerdicts): IndexedSpelling[] {
  const spellings = new Map(own.map((spelling) => [spellingId(spelling), spelling]));
  const ownKeys = new Set(own.map((spelling) => spelling.matchKey));
  const mainRedirect = source.mainRedirect ? spellingsOf(displayNameOf(source.mainRedirect, null)) : [];
  const titleKeys = new Set([...ownKeys, ...mainRedirect.map((spelling) => spelling.matchKey)]);
  for (const alias of source.aliases) {
    const shown = displayNameOf(alias, null);
    if (endsWithLegalForm(shown)) {
      verdicts.legalForms.push(matchKey(shown));
      continue;
    }
    const namesTheArticle = shown !== alias.replace(/_/g, " ").trim();
    for (const spelling of writtenSpellingsOf(shown)) {
      if (spellings.has(spellingId(spelling))) continue;
      const isShort = spelling.matchKey.length <= SHORT_ALIAS_LETTERS && !titleKeys.has(spelling.matchKey);
      const isOtherWord = isCommonWord(spelling, words) && !namesTheArticle && !ownKeys.has(spelling.matchKey) && !isWordForName(spelling, source, words);
      if (isShort) verdicts.shortAliases.push(spelling.matchKey);
      else if (isOtherWord) verdicts.commonAliases.push(spelling.matchKey);
      else spellings.set(spellingId(spelling), spelling);
    }
  }
  return [...spellings.values()];
}

function withoutDenied(spellings: readonly IndexedSpelling[], denied: ReadonlySet<string> | undefined, verdicts: SpellingVerdicts): IndexedSpelling[] {
  if (!denied) return [...spellings];
  return spellings.filter((spelling) => {
    if (!denied.has(spelling.matchKey)) return true;
    verdicts.denied.push(spelling.matchKey);
    return false;
  });
}

/**
 * A common word counts as this name's spelling only when the name is better known than the word's ordinary meaning:
 * the film Dog doesn't make "dog" a name, Apple Inc. does make "apple" one. A word whose article is the name itself
 * ("Sun"), or that has no article of its own, counts.
 */
function beatsTheWord(spelling: NameSpelling, source: NameSource, words: OrdinaryWords, verdicts: SpellingVerdicts): boolean {
  if (!isCommonWord(spelling, words)) return true;
  const meaning = words.meanings.get(spelling.matchKey);
  if (!meaning || meaning.item === source.wikidataId) return true;
  const beats = source.fame > meaning.fame;
  (beats ? verdicts.keptForFame : verdicts.blocked).push(spelling.matchKey);
  return beats;
}

/**
 * The word's own article is itself a name ("paris" is Paris). A place's short name may share it: the lookup credits
 * the better-known name, so Paris, Texas spelling "paris" never takes it from Paris.
 */
const isWordAName = (spelling: NameSpelling, words: OrdinaryWords) => words.meanings.get(spelling.matchKey)?.isName === true;

const isWordForName = (spelling: NameSpelling, source: NameSource, words: OrdinaryWords) => words.meanings.get(spelling.matchKey)?.item === source.wikidataId;

const isCommonWord = (spelling: NameSpelling, words: OrdinaryWords) => spelling.initials.length === 1 && words.common.has(spelling.matchKey);

/**
 * A place's name before the first comma of its title, the name people use: "Yonkers" of "Yonkers, New York". Null
 * for a title without a comma, and for any other kind of name: "Crosby, Stills, Nash & Young" isn't "Crosby".
 */
function shortPlaceNameOf(name: string, kind: NameKind): string | null {
  if (!PLACE_KINDS.has(kind)) return null;
  const comma = name.indexOf(",");
  return comma > 0 ? name.slice(0, comma).trim() || null : null;
}

const unique = (spellings: readonly IndexedSpelling[]) => [...new Map(spellings.map((spelling) => [spellingId(spelling), spelling])).values()];

const writtenSpellingsOf = (text: string): IndexedSpelling[] => spellingsOf(text).map((spelling) => ({ ...spelling, spelling: text }));

const spellingId = (spelling: NameSpelling) => `${spelling.initials}:${spelling.matchKey}`;

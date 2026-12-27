// A name as the import writes it: the thing, its fame and every accepted spelling (its title and its alternate names),
// with the rules that decide which spellings count.
import { matchKey, type NameSpelling, spellingsOf } from "@initle/core";
import type { OrdinaryWords } from "./common-words";
import { endsWithLegalForm } from "./legal-forms";
import type { NameKind } from "./name-kinds";
import { shortNameOf } from "./short-names";

/**
 * A spelling to write, with the text it is read from ("Senator Amidala"), which the reveal shows, and its fame: the
 * name's for its title, short name and initials ("SRK"), else its redirect's own views (0 for an alias with none), so
 * an obscure alias counts when typed but never ranks as famous.
 */
export type IndexedSpelling = NameSpelling & { spelling: string; fame: number };

/**
 * What the reveal shows of a name besides its spellings: its article's short description, its
 * kind, a year (negative before the common era) and a country (ISO 3166-1 alpha-2); each null when unknown.
 */
export type NameDetails = { description: string | null; kind: NameKind; year: number | null; country: string | null };

/** A name to write; `wikidataId` is its Wikidata item's number (Q42 is 42). */
export type IndexedName = { wikidataId: number; name: string; details: NameDetails; fame: number; spellings: IndexedSpelling[] };

/**
 * What a name is made from: its article's title, its details, its item's English label (null when it has none), its
 * alternate names (alias redirects and Wikidata's aliases), its most viewed redirect (null when it has none), its
 * fame, and its redirects' own views by their match key.
 */
export type NameSource = {
  wikidataId: number;
  title: string;
  details: NameDetails;
  label: string | null;
  aliases: readonly string[];
  mainRedirect: string | null;
  fame: number;
  redirectViews: ReadonlyMap<string, number>;
};

/**
 * What decides a name's spellings beyond its own: the common words, spellings denied by name ("Bulliam"), common words
 * allowed by name (Queen's "queen"), and each company's stock tickers ("TSLA"), by match key.
 */
export type SpellingRules = {
  words: OrdinaryWords;
  denied: ReadonlyMap<number, ReadonlySet<string>>;
  allowedWords: ReadonlyMap<number, ReadonlySet<string>>;
  tickers: ReadonlyMap<number, ReadonlySet<string>>;
};

/** The spellings each rule left out or let through, by match key, for review.md. */
export type SpellingVerdicts = {
  blocked: string[];
  keptForFame: string[];
  commonAliases: string[];
  shortAliases: string[];
  legalForms: string[];
  tickers: string[];
  surnameFirst: string[];
  speltByInitials: string[];
  denied: string[];
  shortNames: string[];
};

/** A name as shown, what is written of it (null when no spelling is left), and the rules' verdicts on its spellings. */
export type IndexedResult = { name: string; kept: IndexedName | null; verdicts: SpellingVerdicts };

const DISAMBIGUATION = /\s+\([^()]*\)$/;
// An alias this short ("MS", "co") is an abbreviation shared by too many things to name one, unless it is the name.
const SHORT_ALIAS_LETTERS = 3;
// The most frequent words of English: never a name's spelling unless it is the word's own article or the owner's call.
const TOP_COMMON_WORDS = 5_000;
const PERSON_KIND: NameKind = "person";
// The owner's bar for a well-known name, name_settings.well_known_fame's first value (views a year).
const WELL_KNOWN_FAME = 100_000;

/**
 * A Wikipedia title as shown: "Thriller (album)" → "Thriller". Brackets at its end are a disambiguation unless the
 * item's label has them too: "Don't You (Forget About Me)" is the song's name.
 */
export function displayNameOf(title: string, label: string | null): string {
  const text = title.replace(/_/g, " ").trim();
  if (label !== null && label.trim() === text) return text;
  return text.replace(DISAMBIGUATION, "");
}

/** Is the article at its name's own title, Wikipedia's primary topic for it ("South America", not "Messi (film)")? */
export const isPrimaryTitle = (title: string, label: string | null) => displayNameOf(title, label) === title.replace(/_/g, " ").trim();

/**
 * The name with the spellings of its title, of its short name ("Yonkers" of "Yonkers, New York") and of the
 * alternate names the rules let through, each kept once; null when its own name is left out (a name with digits
 * doesn't count, even if an alternate name has none).
 */
export function indexName(source: NameSource, rules: SpellingRules): IndexedResult | null {
  const verdicts = emptyVerdicts();
  const name = displayNameOf(source.title, source.label);
  const own = writtenSpellingsOf(name, source.fame);
  if (!own.length) return null;
  const shortName = shortNameOf(name, source.details.kind);
  const titled = shortName ? unique([...own, ...writtenSpellingsOf(shortName, source.fame)]) : own;
  const withAliases = addAliases(titled, source, rules, verdicts);
  const allowed = withoutDenied(withAliases, rules.denied.get(source.wikidataId), verdicts);
  const notInitials = allowed.filter((spelling) => !isSpeltByItsInitials(spelling, verdicts));
  const spellings = notInitials.filter((spelling) => (spelling.spelling === shortName && isWordAName(spelling, rules.words)) || countsAsTheWord(spelling, source, rules, verdicts));
  if (shortName && spellings.some((spelling) => spelling.spelling === shortName)) verdicts.shortNames.push(shortName);
  return { name, kept: spellings.length ? { wikidataId: source.wikidataId, name, details: source.details, fame: source.fame, spellings } : null, verdicts };
}

export const emptyVerdicts = (): SpellingVerdicts => ({
  blocked: [],
  keptForFame: [],
  commonAliases: [],
  shortAliases: [],
  legalForms: [],
  tickers: [],
  surnameFirst: [],
  speltByInitials: [],
  denied: [],
  shortNames: [],
});

/**
 * The title's spellings, then each alias's. An alias is left out when it ends in a company's legal form ("Spotify
 * AB"), when it is a person's name surname first ("Slater, Kelly"), when it is the company's stock ticker ("TSLA") or short ("BZN"), unless it is the name's title, main redirect
 * or the initials of its title ("SRK" of Shah Rukh Khan), or when it is a common word and isn't the name's own title:
 * "Punter" isn't Ricky Ponting's. A title with a disambiguation is the article's own name ("Apple (company)" names
 * Apple Inc. "Apple"), and so is a word whose own article is the name ("Yonkers" leads to Yonkers, New York).
 */
function addAliases(titled: readonly IndexedSpelling[], source: NameSource, rules: SpellingRules, verdicts: SpellingVerdicts): IndexedSpelling[] {
  const spellings = new Map(titled.map((spelling) => [spellingId(spelling), spelling]));
  const ownKeys = new Set(titled.map((spelling) => spelling.matchKey));
  const mainRedirect = source.mainRedirect ? spellingsOf(displayNameOf(source.mainRedirect, null)) : [];
  const initialsKeys = new Set(titled.map((spelling) => spelling.initials.toLowerCase()));
  const titleKeys = new Set([...ownKeys, ...mainRedirect.map((spelling) => spelling.matchKey), ...initialsKeys]);
  const tickers = rules.tickers.get(source.wikidataId);
  for (const alias of source.aliases) {
    const shown = displayNameOf(alias, null);
    if (endsWithLegalForm(shown)) {
      verdicts.legalForms.push(matchKey(shown));
      continue;
    }
    if (source.details.kind === PERSON_KIND && isSurnameFirst(shown, source.title)) {
      verdicts.surnameFirst.push(matchKey(shown));
      continue;
    }
    const namesTheArticle = shown !== alias.replace(/_/g, " ").trim();
    const fame = initialsKeys.has(matchKey(shown)) ? source.fame : (source.redirectViews.get(matchKey(shown)) ?? 0);
    for (const spelling of writtenSpellingsOf(shown, fame)) {
      if (spellings.has(spellingId(spelling))) continue;
      const isTitle = titleKeys.has(spelling.matchKey);
      const isTicker = !isTitle && tickers?.has(spelling.matchKey) === true;
      const isShort = !isTitle && spelling.matchKey.length <= SHORT_ALIAS_LETTERS;
      const isOtherWord = isCommonWord(spelling, rules.words) && !namesTheArticle && !ownKeys.has(spelling.matchKey) && !isWordForName(spelling, source, rules.words);
      if (isTicker) verdicts.tickers.push(spelling.matchKey);
      else if (isShort) verdicts.shortAliases.push(spelling.matchKey);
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
 * A person's name written surname first, as a catalogue files it ("Slater, Robert Kelly" for Kelly Slater): its
 * initials (SRK) aren't the person's.
 */
function isSurnameFirst(alias: string, title: string): boolean {
  const comma = alias.indexOf(",");
  const surname = displayNameOf(title, null).split(/\s+/).at(-1)!;
  return comma > 0 && matchKey(alias.slice(0, comma)) === matchKey(surname);
}

/**
 * A spelling of its initials alone ("C.A.R." is CAR, spelt "car"; "A$" is A, spelt "a"): typing a round's initials
 * must never score.
 */
function isSpeltByItsInitials(spelling: NameSpelling, verdicts: SpellingVerdicts): boolean {
  const isInitials = spelling.matchKey === spelling.initials.toLowerCase();
  if (isInitials) verdicts.speltByInitials.push(spelling.matchKey);
  return isInitials;
}

/**
 * Whether a common word counts as this name's spelling, however its letters split into words ("Ra:IN", "C.AR"): when the word's article is the name ("Sun"), when
 * the owner allowed it (Queen's "queen"), or when the word is past the TOP_COMMON_WORDS most frequent and the name is
 * well known and better known than the word's pages. Views of an everyday word's article say little of how often the
 * word is meant: "House" has 136,000 a year, the series House twelve times as many, and "house" still isn't its name.
 */
function countsAsTheWord(spelling: NameSpelling, source: NameSource, rules: SpellingRules, verdicts: SpellingVerdicts): boolean {
  const rank = rules.words.common.get(spelling.matchKey);
  if (rank === undefined) return true;
  const meaning = rules.words.meanings.get(spelling.matchKey);
  if (meaning?.item === source.wikidataId) return true;
  const isAllowed = rules.allowedWords.get(source.wikidataId)?.has(spelling.matchKey) === true;
  const counts = isAllowed || (rank > TOP_COMMON_WORDS && source.fame >= WELL_KNOWN_FAME && source.fame > (meaning?.fame ?? 0));
  (counts ? verdicts.keptForFame : verdicts.blocked).push(spelling.matchKey);
  return counts;
}

/**
 * The word's own article is itself a name ("paris" is Paris). A place's short name may share it: the lookup credits
 * the better-known name, so Paris, Texas spelling "paris" never takes it from Paris.
 */
const isWordAName = (spelling: NameSpelling, words: OrdinaryWords) => words.meanings.get(spelling.matchKey)?.isName === true;

const isWordForName = (spelling: NameSpelling, source: NameSource, words: OrdinaryWords) => words.meanings.get(spelling.matchKey)?.item === source.wikidataId;

const isCommonWord = (spelling: NameSpelling, words: OrdinaryWords) => spelling.initials.length === 1 && words.common.has(spelling.matchKey);

const unique = (spellings: readonly IndexedSpelling[]) => [...new Map(spellings.map((spelling) => [spellingId(spelling), spelling])).values()];

const writtenSpellingsOf = (text: string, fame: number): IndexedSpelling[] => spellingsOf(text).map((spelling) => ({ ...spelling, spelling: text, fame }));

export const spellingId = (spelling: NameSpelling) => `${spelling.initials}:${spelling.matchKey}`;

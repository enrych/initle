// An entity as the import writes it: what it is, its views and every alias row (its label, short name and alternate
// names, under each initials reading), with the rules that decide which aliases count.
import { matchKey, type NameSpelling, spellingsOf } from "@initle/core";
import type { OrdinaryWords } from "./common-words";
import type { EntityClass } from "./entity-classes";
import { endsWithLegalForm } from "./legal-forms";
import { shortNameOf } from "./short-names";

/** One entity_aliases row: the text as written ("Senator Amidala"), under one of its initials readings. */
export type IndexedAlias = NameSpelling & { alias: string };

/**
 * One entities row and its aliases. `wikidataId` is its Wikidata item's number (Q42 is 42); `label` its Wikipedia
 * title as shown; `wikipediaViews` its English Wikipedia views over the year before the import.
 */
export type IndexedEntity = { wikidataId: number; label: string; description: string | null; entityClass: EntityClass; wikipediaViews: number; aliases: IndexedAlias[] };

/**
 * What an entity is made from: its article's title and short description, its entity class, its item's English label
 * (null when it has none), its alternate names (alias redirects and Wikidata's aliases), its most viewed redirect
 * (null when it has none), and its views.
 */
export type EntityArticle = {
  wikidataId: number;
  title: string;
  description: string | null;
  entityClass: EntityClass;
  wikidataLabel: string | null;
  alternateNames: readonly string[];
  mainRedirect: string | null;
  wikipediaViews: number;
};

/**
 * What decides an entity's aliases beyond its own: the common words, spellings denied by entity ("Bulliam"), common
 * words allowed by entity (Queen's "queen"), and each company's stock tickers ("TSLA"), by match key.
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

/** An entity's label, what is written of it (null when no alias is left), and the rules' verdicts on its spellings. */
export type IndexedResult = { label: string; kept: IndexedEntity | null; verdicts: SpellingVerdicts };

const DISAMBIGUATION = /\s+\([^()]*\)$/;
// An alias this short ("MS", "co") is an abbreviation shared by too many things to name one, unless it is the name.
const SHORT_ALIAS_LETTERS = 3;
// The most frequent words of English: never a name's spelling unless it is the word's own article or the owner's call.
const TOP_COMMON_WORDS = 5_000;
const PERSON_CLASS: EntityClass = "person";
// The owner's bar for a well-known entity, settings.well_known_min_views (views a year).
const WELL_KNOWN_MIN_VIEWS = 100_000;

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
 * The entity with the aliases of its label, of its short name ("Yonkers" of "Yonkers, New York") and of the
 * alternate names the rules let through, each spelling kept once; null when its label is left out (a label with
 * digits doesn't count, even if an alternate name has none).
 */
export function indexEntity(article: EntityArticle, rules: SpellingRules): IndexedResult | null {
  const verdicts = emptyVerdicts();
  const label = displayNameOf(article.title, article.wikidataLabel);
  const own = aliasesOf(label);
  if (!own.length) return null;
  const shortName = shortNameOf(label, article.entityClass);
  const titled = shortName ? unique([...own, ...aliasesOf(shortName)]) : own;
  const withAlternates = addAlternateNames(titled, article, rules, verdicts);
  const allowed = withoutDenied(withAlternates, rules.denied.get(article.wikidataId), verdicts);
  const notInitials = allowed.filter((alias) => !isSpeltByItsInitials(alias, verdicts));
  const aliases = notInitials.filter((alias) => (alias.alias === shortName && isWordAName(alias, rules.words)) || countsAsTheWord(alias, article, rules, verdicts));
  if (shortName && aliases.some((alias) => alias.alias === shortName)) verdicts.shortNames.push(shortName);
  const kept = aliases.length ? { wikidataId: article.wikidataId, label, description: article.description, entityClass: article.entityClass, wikipediaViews: article.wikipediaViews, aliases } : null;
  return { label, kept, verdicts };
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
 * The label's aliases, then each alternate name's. An alternate name is left out when it ends in a company's legal
 * form ("Spotify AB"), when it is a person's name surname first ("Slater, Kelly"), when it is the company's stock
 * ticker ("TSLA") or short ("BZN"), unless it is the entity's title, main redirect or the initials of its title ("SRK"
 * of Shah Rukh Khan), or when it is a common word and isn't the entity's own title: "Punter" isn't Ricky Ponting's. A
 * title with a disambiguation is the article's own name ("Apple (company)" names Apple Inc. "Apple"), and so is a word
 * whose own article is the entity ("Yonkers" leads to Yonkers, New York).
 */
function addAlternateNames(titled: readonly IndexedAlias[], article: EntityArticle, rules: SpellingRules, verdicts: SpellingVerdicts): IndexedAlias[] {
  const aliases = new Map(titled.map((alias) => [spellingId(alias), alias]));
  const ownKeys = new Set(titled.map((alias) => alias.matchKey));
  const mainRedirect = article.mainRedirect ? spellingsOf(displayNameOf(article.mainRedirect, null)) : [];
  const initialsKeys = new Set(titled.map((alias) => alias.initials.toLowerCase()));
  const titleKeys = new Set([...ownKeys, ...mainRedirect.map((spelling) => spelling.matchKey), ...initialsKeys]);
  const tickers = rules.tickers.get(article.wikidataId);
  for (const alternateName of article.alternateNames) {
    const shown = displayNameOf(alternateName, null);
    if (endsWithLegalForm(shown)) {
      verdicts.legalForms.push(matchKey(shown));
      continue;
    }
    if (article.entityClass === PERSON_CLASS && isSurnameFirst(shown, article.title)) {
      verdicts.surnameFirst.push(matchKey(shown));
      continue;
    }
    const namesTheArticle = shown !== alternateName.replace(/_/g, " ").trim();
    for (const alias of aliasesOf(shown)) {
      if (aliases.has(spellingId(alias))) continue;
      const isTitle = titleKeys.has(alias.matchKey);
      const isTicker = !isTitle && tickers?.has(alias.matchKey) === true;
      const isShort = !isTitle && alias.matchKey.length <= SHORT_ALIAS_LETTERS;
      const isOtherWord = isCommonWord(alias, rules.words) && !namesTheArticle && !ownKeys.has(alias.matchKey) && !isWordForEntity(alias, article, rules.words);
      if (isTicker) verdicts.tickers.push(alias.matchKey);
      else if (isShort) verdicts.shortAliases.push(alias.matchKey);
      else if (isOtherWord) verdicts.commonAliases.push(alias.matchKey);
      else aliases.set(spellingId(alias), alias);
    }
  }
  return [...aliases.values()];
}

function withoutDenied(aliases: readonly IndexedAlias[], denied: ReadonlySet<string> | undefined, verdicts: SpellingVerdicts): IndexedAlias[] {
  if (!denied) return [...aliases];
  return aliases.filter((alias) => {
    if (!denied.has(alias.matchKey)) return true;
    verdicts.denied.push(alias.matchKey);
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
function countsAsTheWord(spelling: NameSpelling, article: EntityArticle, rules: SpellingRules, verdicts: SpellingVerdicts): boolean {
  const rank = rules.words.common.get(spelling.matchKey);
  if (rank === undefined) return true;
  const meaning = rules.words.meanings.get(spelling.matchKey);
  if (meaning?.item === article.wikidataId) return true;
  const isAllowed = rules.allowedWords.get(article.wikidataId)?.has(spelling.matchKey) === true;
  const counts = isAllowed || (rank > TOP_COMMON_WORDS && article.wikipediaViews >= WELL_KNOWN_MIN_VIEWS && article.wikipediaViews > (meaning?.views ?? 0));
  (counts ? verdicts.keptForFame : verdicts.blocked).push(spelling.matchKey);
  return counts;
}

/**
 * The word's own article is itself a name ("paris" is Paris). A place's short name may share it: the lookup credits
 * the better-known name, so Paris, Texas spelling "paris" never takes it from Paris.
 */
const isWordAName = (spelling: NameSpelling, words: OrdinaryWords) => words.meanings.get(spelling.matchKey)?.isName === true;

const isWordForEntity = (spelling: NameSpelling, article: EntityArticle, words: OrdinaryWords) => words.meanings.get(spelling.matchKey)?.item === article.wikidataId;

const isCommonWord = (spelling: NameSpelling, words: OrdinaryWords) => spelling.initials.length === 1 && words.common.has(spelling.matchKey);

const unique = (aliases: readonly IndexedAlias[]) => [...new Map(aliases.map((alias) => [spellingId(alias), alias])).values()];

const aliasesOf = (text: string): IndexedAlias[] => spellingsOf(text).map((spelling) => ({ ...spelling, alias: text }));

export const spellingId = (spelling: NameSpelling) => `${spelling.initials}:${spelling.matchKey}`;

// Which Wikipedia redirects are another name for the thing itself, by the redirect categories editors tag them with
// (https://en.wikipedia.org/wiki/Wikipedia:Template_index/Redirect_pages). Most redirects aren't: a member's name to
// the band, a song to the album, a misspelling, a pejorative. Untagged redirects (over half) are left out too.

/** Another name for the same thing. */
const ALIAS_CATEGORIES = new Set([
  "Redirects from alternative names",
  "Redirects from alternative spellings",
  "Redirects from alternative transliterations",
  "Redirects from alternative punctuations",
  "Redirects from alternative hyphenations",
  "Redirects from alternative spacings",
  "Redirects from other capitalisations",
  "Redirects from modifications",
  "Redirects from stylizations",
  "Redirects from titles without diacritics",
  "Redirects from titles with diacritics",
  "Redirects from short names",
  "Redirects from long names",
  "Redirects from initialisms",
  "Redirects from acronyms",
  "Redirects from abbreviations",
  "Redirects from former names",
  "Redirects from birth names",
  "Redirects from stage names",
  "Redirects from married names",
  "Redirects from pen names",
  "Redirects from pseudonyms",
  "Redirects from personal names",
  "Redirects from names with title",
  "Redirects from surnames",
  "Redirects from colloquial names",
  "Redirects from nicknames",
  "Redirects from brand names",
  "Redirects from trade names",
  "Redirects from unnecessary disambiguation",
]);

/** Not the thing's name, even when also tagged as one above. */
const NOT_ALIAS_CATEGORIES = new Set([
  "Redirects from misspellings",
  "Redirects from miscapitalisations",
  "Redirects from incorrect names",
  "Redirects from non-neutral names",
  "Redirects from adjectives",
  "Redirects from subtopics",
  "Redirects to related topics",
  "Redirects from related words",
  "Redirects from merges",
  "Redirects from members",
  "Redirects from songs",
  "Redirects from albums",
  "Redirects from films",
  "Redirects from lyrics",
  "Redirects from quotations",
  "Redirects from slogans",
  "Redirects from fictional characters",
  "Redirects from eponyms",
  "Redirects from ambiguous terms",
  "Redirects to sections",
  "Redirects from X usernames",
  "Redirects from stock symbols",
  "Redirects from ISO 3166 codes",
  "Redirects from UN/LOCODE",
  "Redirects from .com domain names",
]);

/** The categories that decide: only these are read from the dumps. */
export const REDIRECT_CATEGORIES: ReadonlySet<string> = new Set([...ALIAS_CATEGORIES, ...NOT_ALIAS_CATEGORIES]);

/** Is a redirect with these categories another name for its target? */
export function isAliasRedirect(categories: readonly string[]): boolean {
  return categories.some((category) => ALIAS_CATEGORIES.has(category)) && !categories.some((category) => NOT_ALIAS_CATEGORIES.has(category));
}

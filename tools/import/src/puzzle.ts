// The rules that turn one Wikidata item into a puzzle: its title becomes the answer, its creator the hint, its
// description the "About this" line. Each follows the game's own checks (@initle/core), so what passes here plays.
import { type PuzzleProblem, checkPhrase, cleanText, puzzleProblem, puzzleProblemText, wordKey } from "@initle/core";
import type { Pack } from "./packs";
import type { Puzzle } from "./batch";
import type { RawItem } from "./fetch";

/** A value, or why there is none: `reason` is one of a fixed few, `detail` names what it was about. */
export type Result<T> = { ok: true; value: T } | { ok: false; reason: string; detail?: string };

/** Longest "About this" line: the limit migration 0017 enforces on puzzles.about. */
export const ABOUT_MAX = 200;

/** Letters must be Latin (the game takes romanised titles only); these are the only other characters allowed. */
const ALLOWED = /^[\p{Script=Latin}\p{N} '’:,.!?&()\-–—]+$/u;

/** The database's rule for an answer's initials (migration 0020's trigger): a letter, digit or '&' it can see. */
const HAS_INITIALS = /[A-Za-z0-9&]/;

/** Longest name a hint takes: a creator's, and a fallback's (e.g. a TV network). */
const CREATOR_NAME_MAX = 40;
const FALLBACK_NAME_MAX = 30;
/** How many creators, and fallbacks, a hint tries one by one. */
const CREATORS_TRIED = 3;
const FALLBACKS_TRIED = 2;
/** Fewest words a description needs to read as an "About this" line, and new words it must add to the hint. */
const ABOUT_MIN_WORDS = 3;
const ABOUT_MIN_NEW_WORDS = 2;

/** Words of a description that add nothing to a hint. */
const SAYS_NOTHING = ["a", "an", "the", "of", "by", "and", "directed", "written", "created", "american", "film", "movie", "novel", "song", "single", "series", "television", "tv"];

/** Typographic and spacing clean-up, the same for titles, names and descriptions. */
function tidy(raw: string): string {
  return cleanText(raw.normalize("NFC"))
    .replace(/[‘’ʼ´`]/g, "'")
    .replace(/[“”"]/g, "")
    .replace(/\s+([,.!?:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** A disambiguation like "(film)" or "(1975 film)" ends a Wikidata label; it isn't part of the title. */
const TRAILING_BRACKETS = /\s*\([^)]*\)$/;

/** Is it written in Latin script only (digits and punctuation allowed)? */
const isRomanised = (s: string) => !/[^\p{Script=Latin}\P{L}]/u.test(s);

/** A title → the puzzle's answer, or why it can't be one. */
export function normaliseTitle(title: string): Result<string> {
  return checkAnswer(tidy(title).replace(TRAILING_BRACKETS, ""));
}

/** An answer → its canonical form, or why the game or D1 would refuse it. Checking the result again changes nothing. */
function checkAnswer(raw: string): Result<string> {
  const answer = tidy(raw);
  if (TRAILING_BRACKETS.test(answer)) return { ok: false, reason: "ends in brackets (read as a disambiguation)" };
  if (!isRomanised(answer)) return { ok: false, reason: "not romanised" };
  if (!ALLOWED.test(answer)) return { ok: false, reason: "unsupported characters" };
  // The game's rule for a phrase (2–8 words, 60 characters, no blocked words): a fake must be able to match it.
  const phrase = checkPhrase(answer, true);
  if (!phrase.ok) return { ok: false, reason: phrase.message.replace(/\.$/, "").toLowerCase() };
  if (!HAS_INITIALS.test(phrase.text)) return { ok: false, reason: "no plain letter or digit (no initials)" };
  return { ok: true, value: phrase.text };
}

/** The first hint that gives no answer word away, or why there is none (the first candidate's problem). */
export function makeHint(pack: Pack, item: RawItem, answer: string): Result<string> {
  const candidates = hintCandidates(pack, item);
  if (!candidates.length) return { ok: false, reason: "no creator to name in the hint" };
  const firstProblem = puzzleProblem(answer, candidates[0]!);
  if (!firstProblem) return { ok: true, value: candidates[0]! };
  const safe = candidates.slice(1).find((hint) => !puzzleProblem(answer, hint));
  return safe ? { ok: true, value: safe } : { ok: false, ...firstProblem };
}

/** Possible hints, most informative first: "1999 film by Lana Wachowski and Lilly Wachowski", each one alone, the fallback. */
function hintCandidates(pack: Pack, item: RawItem): string[] {
  const { noun, fallback } = pack.hint;
  const start = `${item.year ? `${item.year} ` : ""}${noun(item.types)}`;
  const people = item.creators.filter((name) => isRomanised(name) && name.length <= CREATOR_NAME_MAX).map(tidy);
  const candidates: string[] = [];
  if (people.length > 1) candidates.push(`${start} by ${people[0]} and ${people[1]}`);
  for (const person of people.slice(0, CREATORS_TRIED)) candidates.push(`${start} by ${person}`);
  if (fallback) {
    const names = item.fallback.filter((name) => isRomanised(name) && name.length <= FALLBACK_NAME_MAX).map(tidy);
    for (const name of names.slice(0, FALLBACKS_TRIED)) candidates.push(`${start} ${fallback.word} ${name}`);
  }
  return candidates;
}

/** The English description as a one-line "About this", if it reads as one, adds to the hint and gives nothing away. */
export function makeAbout(rawDescription: string | null, answer: string, hint: string): string | null {
  const description = rawDescription ? tidy(rawDescription) : "";
  if (description.split(" ").length < ABOUT_MIN_WORDS || !isRomanised(description)) return null;
  const about = `${description[0]!.toUpperCase()}${description.slice(1)}${/[.!?]$/.test(description) ? "" : "."}`;
  if (about.length > ABOUT_MAX) return null;
  // "directed", "American" and the like don't count as adding something.
  const said = new Set([...hint.split(" "), ...SAYS_NOTHING].map(wordKey));
  const added = new Set(description.split(/[\s\-–—\/]+/).map(wordKey).filter((key) => key && !said.has(key)));
  if (added.size < ABOUT_MIN_NEW_WORDS || puzzleProblem(answer, about)) return null;
  return about;
}

/** Why the game or D1 would refuse this puzzle as it stands (none: they wouldn't). */
export function findPuzzleProblems(p: Puzzle): string[] {
  const problems: string[] = [];
  const answer = checkAnswer(p.answer);
  if (!answer.ok) problems.push(answer.reason);
  else if (answer.value !== p.answer) problems.push("not normalised");
  // The answer's own rules already cover its word count: only an answer that passes them is checked with its hint.
  const hint = answer.ok ? puzzleProblem(p.answer, p.hint) : null;
  if (hint) problems.push(puzzleProblemText(hint));
  if (!p.hint.trim()) problems.push("empty hint");
  if (p.about !== null && !p.about.trim()) problems.push("empty about");
  if (p.about !== null && p.about.length > ABOUT_MAX) problems.push(`about over ${ABOUT_MAX} characters`);
  if (p.aliases.some((alias) => !alias.trim())) problems.push("bad aliases");
  return problems;
}

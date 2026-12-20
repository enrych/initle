// Wikidata items → puzzles (#104), pure: normalise the title into an answer, apply the game's own checks (core), write
// a hint from the structured data that gives no answer word away, and drop what the pack already has.
import { checkPhrase, cleanText, phraseKey, puzzleProblems, wordKey } from "@initle/core";
import type { PackSpec } from "./packs";
import type { RawItem } from "./wikidata";

/** A puzzle ready for review and publishing. */
export type Puzzle = {
  pack: string;
  answer: string;
  hint: string;
  about: string | null;
  aliases: string[];
  /** "wikidata:Q12345" (puzzles.source). */
  source: string;
  sitelinks: number;
  year: number | null;
};

export type Reject = { pack: string; source: string; label: string; sitelinks: number; reason: string };

/** What D1 already has, for one pack. */
export type Existing = { id: string; answer: string; aliases: string[]; source: string | null };

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

/** Letters must be Latin (romanised titles only, #82 D19); these are the only other characters allowed. */
const ALLOWED = /^[\p{Script=Latin}\p{N} '’:,.!?&()\-–—]+$/u;

/** Typographic and spacing clean-up, the same for titles, names and descriptions. */
export function tidy(raw: string): string {
  return cleanText(raw.normalize("NFC"))
    .replace(/[‘’ʼ´`]/g, "'")
    .replace(/[“”"]/g, "")
    .replace(/\s+([,.!?:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Is it written in Latin script only (digits and punctuation allowed)? */
export const isRomanised = (s: string) => !/[^\p{Script=Latin}\P{L}]/u.test(s);

/** A Wikidata label → a puzzle answer, or why it can't be one. */
export function normaliseTitle(label: string): Result<string> {
  // A disambiguation like "(film)" or "(1975 film)" isn't part of the title.
  const answer = tidy(label).replace(/\s*\([^)]*\)$/, "");
  if (!isRomanised(answer)) return { ok: false, reason: "not romanised" };
  if (!ALLOWED.test(answer)) return { ok: false, reason: "unsupported characters" };
  // The game's rule for a phrase (2–8 words, 60 characters, no blocked words): a fake must be able to match it.
  const phrase = checkPhrase(answer, true);
  if (!phrase.ok) return { ok: false, reason: phrase.message.replace(/\.$/, "").toLowerCase() };
  return { ok: true, value: phrase.text };
}

/** Why the game would refuse this answer and hint (core puzzleProblems), or null. */
export function hintProblem(pack: string, answer: string, hint: string): string | null {
  return puzzleProblems([{ id: "x", pack, text: answer, hint, aliases: [] }]).get("x") ?? null;
}

const names = (list: readonly string[]) => (list.length > 1 ? `${list[0]} and ${list[1]}` : (list[0] ?? ""));

/** Hint candidates, most informative first. */
export function hintCandidates(spec: PackSpec, item: RawItem): string[] {
  const noun = spec.noun(item.types);
  const year = item.year ? `${item.year} ` : "";
  const people = item.creators.filter((n) => isRomanised(n) && n.length <= 40).map(tidy);
  const fallback = item.fallback.filter((n) => isRomanised(n) && n.length <= 30).map(tidy);
  const out: string[] = [];
  if (people.length > 1) out.push(`${year}${noun} by ${names(people.slice(0, 2))}`);
  for (const p of people.slice(0, 3)) out.push(`${year}${noun} by ${p}`);
  if (spec.fallbackWord) for (const f of fallback.slice(0, 2)) out.push(`${year}${noun} ${spec.fallbackWord} ${f}`);
  return out;
}

/** The first hint candidate that gives no answer word away, or why there is none. */
export function makeHint(spec: PackSpec, item: RawItem, answer: string): Result<string> {
  const candidates = hintCandidates(spec, item);
  if (!candidates.length) return { ok: false, reason: "no creator to name in the hint" };
  for (const hint of candidates) if (!hintProblem(spec.id, answer, hint)) return { ok: true, value: hint };
  return { ok: false, reason: hintProblem(spec.id, answer, candidates[0]!)! };
}

/** Longest "About this" line: the limit migration 0017 enforces on puzzles.about. */
export const ABOUT_MAX = 200;

/** Words of a description that add nothing to a hint. */
const SAYS_NOTHING = ["a", "an", "the", "of", "by", "and", "directed", "written", "created", "american", "film", "movie", "novel", "song", "single", "series", "television", "tv"];

/** The English description as a one-line "About this" (D15), if it reads as one and gives nothing away. */
export function makeAbout(item: RawItem, answer: string, hint: string, pack: string): string | null {
  const d = item.description ? tidy(item.description) : "";
  if (d.split(" ").length < 3 || !isRomanised(d)) return null;
  const about = `${d[0]!.toUpperCase()}${d.slice(1)}${/[.!?]$/.test(d) ? "" : "."}`;
  if (about.length > ABOUT_MAX) return null;
  // It must add something: at least two words the hint doesn't already say ("directed", "American" don't count).
  const said = new Set([...hint.split(" "), ...SAYS_NOTHING].map(wordKey));
  const adds = new Set(d.split(/[\s\-–—\/]+/).map(wordKey).filter((k) => k && !said.has(k)));
  if (adds.size < 2 || hintProblem(pack, answer, about)) return null;
  return about;
}

/** Keys an answer is known by in a pack: its own and its aliases'. */
const keysOf = (answer: string, aliases: readonly string[]) => [answer, ...aliases].map(phraseKey);

/** Puzzles of a batch that D1 has now (same source, or same answer in the pack), with why: the publish-time recheck. */
export function alreadyInD1(puzzles: readonly Puzzle[], existing: readonly (Existing & { pack: string })[]): Map<string, string> {
  const bySource = new Map(existing.filter((e) => e.source).map((e) => [e.source!, e.id]));
  const byKey = new Map(existing.flatMap((e) => keysOf(e.answer, e.aliases).map((k) => [`${e.pack}:${k}`, e.id] as const)));
  const found = new Map<string, string>();
  for (const p of puzzles) {
    const id = bySource.get(p.source) ?? byKey.get(`${p.pack}:${phraseKey(p.answer)}`);
    if (id) found.set(p.source, id);
  }
  return found;
}

/**
 * The pack's items at or above `threshold` sitelinks, most popular first → new puzzles and rejects. Stops after
 * `limit` puzzles (rejects then cover only the items looked at).
 */
export function buildPack(
  spec: PackSpec,
  items: readonly RawItem[],
  existing: readonly Existing[],
  {
    threshold = spec.threshold,
    limit = Infinity,
    thisYear = new Date().getUTCFullYear(),
  }: { threshold?: number; limit?: number; thisYear?: number } = {},
): { puzzles: Puzzle[]; rejects: Reject[] } {
  const taken = new Map<string, string>();
  for (const e of existing) for (const k of keysOf(e.answer, e.aliases)) taken.set(k, `already in the pack (${e.id})`);
  const sources = new Set(existing.map((e) => e.source).filter(Boolean));
  const puzzles: Puzzle[] = [];
  const rejects: Reject[] = [];
  const sorted = items
    .filter((i) => i.sitelinks >= threshold)
    .sort((a, b) => b.sitelinks - a.sitelinks || Number(a.qid.slice(1)) - Number(b.qid.slice(1)));
  for (const item of sorted) {
    if (puzzles.length >= limit) break;
    const source = `wikidata:${item.qid}`;
    const reject = (reason: string) => rejects.push({ pack: spec.id, source, label: item.label, sitelinks: item.sitelinks, reason });
    if (sources.has(source)) {
      reject("already imported");
      continue;
    }
    if (item.year && item.year > thisYear) {
      reject("not out yet");
      continue;
    }
    const answer = normaliseTitle(item.label);
    if (!answer.ok) {
      reject(answer.reason);
      continue;
    }
    const dupe = taken.get(phraseKey(answer.value));
    if (dupe) {
      reject(dupe);
      continue;
    }
    const hint = makeHint(spec, item, answer.value);
    if (!hint.ok) {
      reject(hint.reason);
      continue;
    }
    taken.set(phraseKey(answer.value), `same answer as ${source} (more popular) in this batch`);
    sources.add(source);
    puzzles.push({
      pack: spec.id,
      answer: answer.value,
      hint: hint.value,
      about: makeAbout(item, answer.value, hint.value, spec.id),
      aliases: [],
      source,
      sitelinks: item.sitelinks,
      year: item.year,
    });
  }
  return { puzzles, rejects };
}

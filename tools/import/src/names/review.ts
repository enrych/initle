// review.md of a names build: what the owner reads before publishing. Counts per class, the best known of each, a
// random sample to eyeball for kinds that slipped in, and which of today's puzzles the index covers.
import { matchKey, mulberry32, shuffle } from "@initle/core";
import type { PuzzleInD1 } from "../d1";
import type { BuiltName } from "./build";
import type { NameClass } from "./classes";
import type { NamesRun } from "./fetch";
import type { SpellingVerdicts } from "./indexed-name";
import { OTHER_KIND } from "./name-kinds";

/** The spelling rules' work, each spelling with its name ("dog (Dog)"), and the names left with no spelling. */
export type SpellingRulesReport = SpellingVerdicts & { namesLeftOut: number };

/** A spelling a name lost, with the name's fame: "house (House)", 1,592,262. */
export type LostSpelling = { label: string; fame: number };

export type BuildReport = {
  run: NamesRun;
  articles: number;
  redirects: number;
  aliases: number;
  names: readonly BuiltName[];
  classes: readonly NameClass[];
  spellingRules: SpellingRulesReport;
  /** Spellings that Wikidata's English aliases add to Wikipedia's ("keanu (Keanu Reeves)"). */
  wikidataAliases: string[];
  /** Common words the names would have, best known first in review.md: the owner's list to allow (allowed-words.ts). */
  blockedWords: LostSpelling[];
  /** Aliases left out for being another name's primary title: "southamerica (South Park)". */
  takenByTitles: string[];
  /** Names only a proper-name class lets in (classes.ts): kinds or under a denied class otherwise. */
  byProperName: readonly BuiltName[];
  puzzles: readonly PuzzleInD1[];
};

const BEST_KNOWN_SHOWN = 8;
const SAMPLE_SIZE = 200;
const COMMON_WORD_SAMPLE_SIZE = 100;
const WIKIDATA_ALIAS_SAMPLE_SIZE = 50;
const SHORT_NAME_SAMPLE_SIZE = 30;
const PROPER_NAME_SAMPLE_SIZE = 30;
const PROPER_NAME_BEST_KNOWN = 20;
const BLOCKED_BEST_KNOWN = 40;
const ALIAS_SAMPLE_SIZE = 50;
const DETAILS_SAMPLE_SIZE = 20;
// The same sample on every build of the same names, so two reviews can be compared.
const SAMPLE_SEED = 189;
const WIKIDATA_SOURCE = /^wikidata:Q(\d+)$/;

export function reviewMarkdown(report: BuildReport): string {
  return [header(report), classTable(report), sample(report.names), detailsSection(report.names), properNameSection(report.byProperName), wikidataAliasSection(report.wikidataAliases), spellingRulesSection(report), puzzleCoverage(report)].join("\n\n") + "\n";
}

function header({ run, articles, redirects, aliases, names, spellingRules }: BuildReport): string {
  const ownNameLeftOut = articles - names.length - spellingRules.namesLeftOut;
  const spellings = names.reduce((sum, n) => sum + n.spellings.length, 0);
  return [
    `# Names index: English Wikipedia of ${run.dumpDate}, Wikidata of ${run.wikidataDate}`,
    "",
    `- Fame: English Wikipedia views by people, ${run.months[0]} to ${run.months.at(-1)}.`,
    `- ${articles} articles are about an item of an allowed class; ${names.length} are names (${ownNameLeftOut} left out for digits or another script, ${spellingRules.namesLeftOut} for having no spelling the rules let through).`,
    `- ${spellings} spellings. Of ${redirects} redirects to these articles, ${aliases} are tagged as another name and kept.`,
  ].join("\n");
}

function classTable({ names, classes }: BuildReport): string {
  const rows = classes.map((nameClass, index) => {
    const members = names.filter((n) => n.classes.includes(index));
    const bestKnown = [...members].sort((a, b) => b.fame - a.fame).slice(0, BEST_KNOWN_SHOWN);
    return `| ${nameClass.label} (${nameClass.id}) | ${members.length} | ${bestKnown.map((n) => n.name).join(", ")} |`;
  });
  return ["## Per class", "", "A name is counted in every class it's an instance of.", "", "| Class | Names | Best known |", "|---|---|---|", ...rows].join("\n");
}

function sample(names: readonly BuiltName[]): string {
  const picked = shuffle(names, mulberry32(SAMPLE_SEED)).slice(0, SAMPLE_SIZE);
  return [`## ${SAMPLE_SIZE} names at random`, "", picked.map((n) => `${n.name} (Q${n.wikidataId}, ${n.fame} views)`).join(" · ")].join("\n");
}

/** How many names have each detail, by kind, and some names with all of theirs. */
function detailsSection(names: readonly BuiltName[]): string {
  const share = (has: (name: BuiltName) => boolean) => `${((100 * names.filter(has).length) / names.length).toFixed(1)}%`;
  const kinds = new Map<string, number>();
  for (const name of names) kinds.set(name.details.kind, (kinds.get(name.details.kind) ?? 0) + 1);
  const picked = shuffle(names, mulberry32(SAMPLE_SEED)).slice(0, DETAILS_SAMPLE_SIZE);
  return [
    "## Details for the reveal",
    "",
    `Names with a description ${share((n) => n.details.description !== null)}, a kind other than other ${share((n) => n.details.kind !== OTHER_KIND)}, a year ${share((n) => n.details.year !== null)}, a country ${share((n) => n.details.country !== null)}.`,
    "",
    `Kinds: ${[...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${kind} ${count}`).join(" · ")}`,
    "",
    `${DETAILS_SAMPLE_SIZE} at random:`,
    "",
    ...picked.map((n) => `- ${n.name} (Q${n.wikidataId}): ${n.details.kind}, ${n.details.year ?? "-"}, ${n.details.country ?? "-"}, "${n.details.description ?? "-"}"; spellings ${n.spellings.map((s) => `${s.initials} "${s.spelling}"`).join(", ")}`),
  ].join("\n");
}

function wikidataAliasSection(added: readonly string[]): string {
  const picked = shuffle(added, mulberry32(SAMPLE_SEED)).slice(0, WIKIDATA_ALIAS_SAMPLE_SIZE).join(" · ");
  return ["## Wikidata's aliases", "", `${added.length} spellings come from Wikidata's English aliases alone. ${WIKIDATA_ALIAS_SAMPLE_SIZE} at random: ${picked}`].join("\n");
}

function properNameSection(names: readonly BuiltName[]): string {
  const bestKnown = [...names].sort((a, b) => b.fame - a.fame).slice(0, PROPER_NAME_BEST_KNOWN);
  const picked = shuffle(names, mulberry32(SAMPLE_SEED)).slice(0, PROPER_NAME_SAMPLE_SIZE);
  const shown = (list: readonly BuiltName[]) => list.map((n) => `${n.name} (Q${n.wikidataId}, ${n.fame})`).join(" · ");
  return [
    "## Proper-name classes",
    "",
    `${names.length} names are in only by a proper-name class (classes.ts): Wikidata also files them as a kind or under a denied class.`,
    "",
    `${PROPER_NAME_BEST_KNOWN} best known: ${shown(bestKnown)}`,
    "",
    `${PROPER_NAME_SAMPLE_SIZE} at random: ${shown(picked)}`,
  ].join("\n");
}

function spellingRulesSection({ spellingRules, blockedWords, takenByTitles }: BuildReport): string {
  const { blocked, keptForFame, commonAliases, shortAliases, legalForms, tickers, surnameFirst, speltByInitials, denied, shortNames, namesLeftOut } = spellingRules;
  const pick = (list: readonly string[], size: number) => shuffle(list, mulberry32(SAMPLE_SEED)).slice(0, size).join(" · ");
  const bestKnownBlocked = [...blockedWords].sort((a, b) => b.fame - a.fame).slice(0, BLOCKED_BEST_KNOWN);
  return [
    "## Spelling rules",
    "",
    `- Common words: ${blocked.length} one-word spellings left out, the word being too common or its pages better known than the name; ${keptForFame.length} kept, the name being better known.`,
    `- Aliases: ${commonAliases.length} left out for being a common word, ${shortAliases.length} for being three letters or fewer, ${legalForms.length} for ending in a company's legal form, ${tickers.length} for being a stock ticker, ${surnameFirst.length} for being a person's name surname first.`,
    `- Spelt by their initials alone ("C.A.R." as "car"): ${speltByInitials.length} left out.`,
    `- Another name's primary title: ${takenByTitles.length} aliases left out.`,
    `- Short names: ${shortNames.length} written, a place's title before its first comma, a company's or a club's without its legal form.`,
    `- Denied by name (denied-spellings.ts): ${denied.length}${denied.length ? `: ${denied.join(" · ")}` : ""}.`,
    `- ${namesLeftOut} names were left with no spelling and aren't written.`,
    "",
    `${BLOCKED_BEST_KNOWN} best-known names' common words left out (allowed-words.ts can let one count): ${bestKnownBlocked.map((lost) => `${lost.label} ${lost.fame}`).join(" · ")}`,
    "",
    `${COMMON_WORD_SAMPLE_SIZE} left out at random: ${pick(blocked, COMMON_WORD_SAMPLE_SIZE)}`,
    "",
    `${COMMON_WORD_SAMPLE_SIZE} kept for fame at random: ${pick(keptForFame, COMMON_WORD_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} common-word aliases left out at random: ${pick(commonAliases, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} short aliases left out at random: ${pick(shortAliases, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} legal-form aliases left out at random: ${pick(legalForms, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} stock tickers left out at random: ${pick(tickers, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} surname-first aliases left out at random: ${pick(surnameFirst, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} spellings of initials left out at random: ${pick(speltByInitials, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${ALIAS_SAMPLE_SIZE} aliases left out for another name's primary title at random: ${pick(takenByTitles, ALIAS_SAMPLE_SIZE)}`,
    "",
    `${SHORT_NAME_SAMPLE_SIZE} short names at random: ${pick(shortNames, SHORT_NAME_SAMPLE_SIZE)}`,
  ].join("\n");
}

/** Today's puzzles the index has, by their Wikidata item or else by their answer's match key. */
function puzzleCoverage({ names, puzzles }: BuildReport): string {
  const items = new Set(names.map((n) => n.wikidataId));
  const keys = new Set(names.flatMap((n) => n.spellings.map((s) => s.matchKey)));
  const missing = puzzles.filter((p) => !isCovered(p, items, keys));
  return [
    "## Today's puzzles",
    "",
    `${puzzles.length - missing.length} of ${puzzles.length} are in the index (by Wikidata item, else by name). Not in it:`,
    "",
    ...missing.map((p) => `- ${p.pack}: ${p.answer}${p.source ? ` (${p.source})` : ""}`),
  ].join("\n");
}

function isCovered(puzzle: PuzzleInD1, items: ReadonlySet<number>, keys: ReadonlySet<string>): boolean {
  const item = puzzle.source ? WIKIDATA_SOURCE.exec(puzzle.source)?.[1] : undefined;
  return (item !== undefined && items.has(Number(item))) || keys.has(matchKey(puzzle.answer));
}

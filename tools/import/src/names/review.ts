// review.md of a names build: what the owner reads before publishing. Counts per class, the best known of each, a
// random sample to eyeball for kinds that slipped in, and which of today's puzzles the index covers.
import { matchKey, mulberry32, shuffle } from "@initle/core";
import type { PuzzleInD1 } from "../d1";
import type { BuiltName } from "./build";
import type { NameClass } from "./classes";
import type { NamesRun } from "./fetch";

/** The common-word rule's work: spellings blocked and kept for fame ("dog (Dog)"), and names left with none. */
export type CommonWordReport = { blocked: string[]; keptForFame: string[]; namesLeftOut: number };

export type BuildReport = {
  run: NamesRun;
  articles: number;
  redirects: number;
  aliases: number;
  names: readonly BuiltName[];
  classes: readonly NameClass[];
  commonWords: CommonWordReport;
  /** Spellings that Wikidata's English aliases add to Wikipedia's ("keanu (Keanu Reeves)"). */
  wikidataAliases: string[];
  puzzles: readonly PuzzleInD1[];
};

const BEST_KNOWN_SHOWN = 8;
const SAMPLE_SIZE = 200;
const COMMON_WORD_SAMPLE_SIZE = 100;
const WIKIDATA_ALIAS_SAMPLE_SIZE = 50;
// The same sample on every build of the same names, so two reviews can be compared.
const SAMPLE_SEED = 189;
const WIKIDATA_SOURCE = /^wikidata:Q(\d+)$/;

export function reviewMarkdown(report: BuildReport): string {
  return [header(report), classTable(report), sample(report.names), wikidataAliasSection(report.wikidataAliases), commonWordSection(report.commonWords), puzzleCoverage(report)].join("\n\n") + "\n";
}

function header({ run, articles, redirects, aliases, names, commonWords }: BuildReport): string {
  const ownNameLeftOut = articles - names.length - commonWords.namesLeftOut;
  const spellings = names.reduce((sum, n) => sum + n.spellings.length, 0);
  return [
    `# Names index: English Wikipedia of ${run.dumpDate}, Wikidata of ${run.wikidataDate}`,
    "",
    `- Fame: English Wikipedia views by people, ${run.months[0]} to ${run.months.at(-1)}.`,
    `- ${articles} articles are about an item of an allowed class; ${names.length} are names (${ownNameLeftOut} left out for digits or another script, ${commonWords.namesLeftOut} for having only ordinary words).`,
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

function wikidataAliasSection(added: readonly string[]): string {
  const picked = shuffle(added, mulberry32(SAMPLE_SEED)).slice(0, WIKIDATA_ALIAS_SAMPLE_SIZE).join(" · ");
  return ["## Wikidata's aliases", "", `${added.length} spellings come from Wikidata's English aliases alone. ${WIKIDATA_ALIAS_SAMPLE_SIZE} at random: ${picked}`].join("\n");
}

function commonWordSection({ blocked, keptForFame, namesLeftOut }: CommonWordReport): string {
  const pick = (list: readonly string[]) => shuffle(list, mulberry32(SAMPLE_SEED)).slice(0, COMMON_WORD_SAMPLE_SIZE).join(" · ");
  return [
    "## Ordinary words",
    "",
    `${blocked.length} one-word spellings were left out: ordinary words whose ordinary meaning is better known than the name; ${namesLeftOut} names were left with none and aren't written. ${keptForFame.length} were kept only because their name is well known.`,
    "",
    `${COMMON_WORD_SAMPLE_SIZE} left out at random: ${pick(blocked)}`,
    "",
    `${COMMON_WORD_SAMPLE_SIZE} kept for fame at random: ${pick(keptForFame)}`,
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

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
  puzzles: readonly PuzzleInD1[];
};

const BEST_KNOWN_SHOWN = 8;
const SAMPLE_SIZE = 200;
const COMMON_WORD_SAMPLE_SIZE = 100;
const WIKIDATA_ALIAS_SAMPLE_SIZE = 50;
const PLACE_SHORT_NAME_SAMPLE_SIZE = 30;
const ALIAS_SAMPLE_SIZE = 50;
const DETAILS_SAMPLE_SIZE = 20;
// The same sample on every build of the same names, so two reviews can be compared.
const SAMPLE_SEED = 189;
const WIKIDATA_SOURCE = /^wikidata:Q(\d+)$/;

export function reviewMarkdown(report: BuildReport): string {
  return [header(report), classTable(report), sample(report.names), detailsSection(report.names), wikidataAliasSection(report.wikidataAliases), spellingRulesSection(report.spellingRules), puzzleCoverage(report)].join("\n\n") + "\n";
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

function spellingRulesSection({ blocked, keptForFame, commonAliases, shortAliases, legalForms, denied, placeShortNames, namesLeftOut }: SpellingRulesReport): string {
  const pick = (list: readonly string[], size: number) => shuffle(list, mulberry32(SAMPLE_SEED)).slice(0, size).join(" · ");
  return [
    "## Spelling rules",
    "",
    `- Common words: ${blocked.length} one-word spellings left out, their word's own article being better known than the name; ${keptForFame.length} kept, the name being better known.`,
    `- Aliases: ${commonAliases.length} left out for being a common word, ${shortAliases.length} for being three letters or fewer, ${legalForms.length} for ending in a company's legal form.`,
    `- Places' short names: ${placeShortNames.length} written, the title's part before its first comma.`,
    `- Denied by name (denied-spellings.ts): ${denied.length}${denied.length ? `: ${denied.join(" · ")}` : ""}.`,
    `- ${namesLeftOut} names were left with no spelling and aren't written.`,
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
    `${PLACE_SHORT_NAME_SAMPLE_SIZE} places' short names at random: ${pick(placeShortNames, PLACE_SHORT_NAME_SAMPLE_SIZE)}`,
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

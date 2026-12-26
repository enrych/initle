// review.md of a names build: what the owner reads before publishing. Counts per class, the best known of each, a
// random sample to eyeball for kinds that slipped in, and which of today's puzzles the index covers.
import { matchKey, mulberry32, shuffle } from "@initle/core";
import type { PuzzleInD1 } from "../d1";
import type { BuiltName } from "./build";
import type { NameClass } from "./classes";
import type { NamesRun } from "./fetch";

export type BuildReport = {
  run: NamesRun;
  articles: number;
  redirects: number;
  aliases: number;
  names: readonly BuiltName[];
  classes: readonly NameClass[];
  puzzles: readonly PuzzleInD1[];
};

const BEST_KNOWN_SHOWN = 8;
const SAMPLE_SIZE = 200;
// The same sample on every build of the same names, so two reviews can be compared.
const SAMPLE_SEED = 189;
const WIKIDATA_SOURCE = /^wikidata:Q(\d+)$/;

export function reviewMarkdown(report: BuildReport): string {
  return [header(report), classTable(report), sample(report.names), puzzleCoverage(report)].join("\n\n") + "\n";
}

function header({ run, articles, redirects, aliases, names }: BuildReport): string {
  const spellings = names.reduce((sum, n) => sum + n.spellings.length, 0);
  return [
    `# Names index: English Wikipedia of ${run.dumpDate}, Wikidata of ${run.wikidataDate}`,
    "",
    `- Fame: English Wikipedia views by people, ${run.months[0]} to ${run.months.at(-1)}.`,
    `- ${articles} articles are about an item of an allowed class; ${names.length} are names (${articles - names.length} left out: digits or another script).`,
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

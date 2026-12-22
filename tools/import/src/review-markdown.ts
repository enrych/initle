// review.md: what's new per pack, the counts at each threshold, and every reject with its reason.
import { countOfPack, ofPack, type Batch, type PackSummary, type Puzzle, type Reject } from "./batch";
import { qidOfSource } from "./source";
import { titleKey } from "./title";

export function reviewMarkdown(batch: Batch, nowInD1: ReadonlySet<string> = new Set()): string {
  const lines = [
    `# Import batch ${batch.name}`,
    "",
    `Built ${batch.createdAt} from each pack's source (Wikidata, CC0; TMDB). Nothing here is published: \`publish\` writes the SQL; the owner applies it.`,
    "",
    "## Counts",
    "",
    "| Pack | New in batch | Rejected (looked at) | In D1, popularity refreshed |",
    "|---|---|---|---|",
    ...Object.keys(batch.packs).map(
      (pack) => `| ${pack} | ${countOfPack(batch.puzzles, pack)} | ${countOfPack(batch.rejects, pack)} | ${countOfPack(batch.refresh, pack)} |`,
    ),
    "",
    "## Thresholds",
    "",
    thresholdsTable(batch.packs),
  ];
  if (nowInD1.size) {
    lines.push("", `**${nowInD1.size} puzzles of this batch are in D1 now** (marked \`=\` below): publish refuses the batch until they're removed.`);
  }
  for (const pack of Object.keys(batch.packs)) {
    lines.push(...newPuzzlesSection(pack, ofPack(batch.puzzles, pack), nowInD1), ...rejectsSection(pack, ofPack(batch.rejects, pack)));
  }
  return lines.join("\n") + "\n";
}

/** Each pack's new puzzles at each of its thresholds. */
export function thresholdsTable(packs: Record<string, PackSummary>): string {
  const rows = Object.entries(packs).map(([pack, summary]) => {
    const counts = Object.entries(summary.available).map(([threshold, n]) => `≥${threshold}: **${n}**`);
    return `| ${pack} | ${summary.fetched} (≥ floor) | ${counts.join(" · ")} | ${summary.threshold} |`;
  });
  return ["| Pack | Items fetched | New puzzles by popularity threshold | Batch threshold |", "|---|---|---|---|", ...rows].join("\n");
}

function newPuzzlesSection(pack: string, puzzles: Puzzle[], nowInD1: ReadonlySet<string>): string[] {
  const line = (p: Puzzle) =>
    `${nowInD1.has(titleKey(p)) ? "=" : "+"} ${p.answer}  —  ${p.hint}${p.about ? `  ·  ${p.about}` : ""}  [${shortKey(p)}, ${p.sitelinks}]`;
  return ["", `## ${pack}: what's new (${puzzles.length})`, "", "```diff", ...puzzles.map(line), "```"];
}

function rejectsSection(pack: string, rejects: Reject[]): string[] {
  if (!rejects.length) return [];
  const byReason = new Map<string, number>();
  for (const r of rejects) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
  return [
    "",
    `### ${pack}: rejected (${rejects.length})`,
    "",
    [...byReason].map(([reason, n]) => `${reason}: ${n}`).join(" · "),
    "",
    "| Title | Reason | Item | Popularity |",
    "|---|---|---|---|",
    ...rejects.map((r) => `| ${tableCell(r.label)} | ${tableCell(rejectText(r))} | [${shortKey(r)}](${pageOf(r)}) | ${r.sitelinks} |`),
  ];
}

type Keys = { source: string | null; imdbId?: string };

/** "Q42", else "tt42". */
const shortKey = (keys: Keys) => (keys.source ? qidOfSource(keys.source) : keys.imdbId!);

/** The title's page: its Wikidata item, else its IMDb page. */
const pageOf = (keys: Keys) => (keys.source ? `https://www.wikidata.org/wiki/${qidOfSource(keys.source)}` : `https://www.imdb.com/title/${keys.imdbId}/`);

const rejectText = (r: Reject) => (r.detail === null ? r.reason : `${r.reason} (${r.detail})`);

const tableCell = (text: string) => text.replaceAll("|", "\\|");

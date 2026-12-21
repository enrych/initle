// review.md: what's new per pack, the counts at each threshold, and every reject with its reason.
import { ofPack, type Batch, type PackSummary, type Puzzle, type Reject } from "./batch";
import { qidOfSource } from "./source";

export function reviewMarkdown(batch: Batch, nowInD1: ReadonlySet<string> = new Set()): string {
  const lines = [
    `# Import batch ${batch.name}`,
    "",
    `Built ${batch.createdAt} from Wikidata (CC0). Nothing here is published: \`publish\` writes the SQL; the owner applies it.`,
    "",
    "## Counts",
    "",
    "| Pack | New in batch | Rejected (looked at) | In D1, popularity refreshed |",
    "|---|---|---|---|",
    ...Object.keys(batch.packs).map(
      (pack) => `| ${pack} | ${ofPack(batch.puzzles, pack).length} | ${ofPack(batch.rejects, pack).length} | ${ofPack(batch.refresh, pack).length} |`,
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
  const rows = Object.entries(packs).map(([pack, info]) => {
    const counts = Object.entries(info.available).map(([threshold, n]) => `≥${threshold}: **${n}**`);
    return `| ${pack} | ${info.fetched} (≥ floor) | ${counts.join(" · ")} | ${info.threshold} |`;
  });
  return ["| Pack | Items fetched | New puzzles by sitelinks threshold | Batch threshold |", "|---|---|---|---|", ...rows].join("\n");
}

function newPuzzlesSection(pack: string, puzzles: Puzzle[], nowInD1: ReadonlySet<string>): string[] {
  const line = (p: Puzzle) =>
    `${nowInD1.has(p.source) ? "=" : "+"} ${p.answer}  —  ${p.hint}${p.about ? `  ·  ${p.about}` : ""}  [${qidOfSource(p.source)}, ${p.sitelinks}]`;
  return ["", `## ${pack}: what's new (${puzzles.length})`, "", "```diff", ...puzzles.map(line), "```"];
}

function rejectsSection(pack: string, rejects: Reject[]): string[] {
  if (!rejects.length) return [];
  const byReason = new Map<string, number>();
  for (const r of rejects) {
    const reason = r.reason.replace(/ \(.*\)$/, ""); // "already in the pack (movies-3)" counts as "already in the pack"
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  }
  return [
    "",
    `### ${pack}: rejected (${rejects.length})`,
    "",
    [...byReason].map(([reason, n]) => `${reason}: ${n}`).join(" · "),
    "",
    "| Title | Reason | Item | Sitelinks |",
    "|---|---|---|---|",
    ...rejects.map((r) => `| ${cell(r.label)} | ${cell(r.reason)} | [${qidOfSource(r.source)}](https://www.wikidata.org/wiki/${qidOfSource(r.source)}) | ${r.sitelinks} |`),
  ];
}

/** A markdown table cell. */
const cell = (text: string) => text.replaceAll("|", "\\|");

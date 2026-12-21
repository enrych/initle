// A batch on disk, in tools/import/batches (gitignored: it holds answers, and the repo is public). Three files:
// batch.json (what publish reads), batch.csv (for a spreadsheet) and review.md (what's new per pack, the counts at
// each threshold, and every reject with its reason).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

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

/** An item that didn't make a puzzle, and why. */
export type Reject = { pack: string; source: string; label: string; sitelinks: number; reason: string };

export type PackInfo = {
  threshold: number;
  limit: number | null;
  /** New puzzles at each reported threshold, without the limit. */
  available: Record<string, number>;
  /** Items fetched (down to the cache's floor), and when. */
  fetched: number;
  fetchedAt: string;
};

/** A puzzle D1 already has, matched to its Wikidata item (by source, else by answer): its popularity to set (#144). */
export type Refresh = { pack: string; id: string; source: string; sitelinks: number };

export type Batch = { name: string; createdAt: string; packs: Record<string, PackInfo>; puzzles: Puzzle[]; rejects: Reject[]; refresh: Refresh[] };

export const BATCHES_DIR = join(import.meta.dirname, "..", "batches");

/** Writes the three files. `nowInD1`: sources a later review found in D1, marked in review.md. */
export async function writeBatch(dir: string, batch: Batch, nowInD1?: ReadonlySet<string>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "batch.json"), JSON.stringify(batch, null, 2) + "\n");
  await writeFile(join(dir, "batch.csv"), toCsv(batch.puzzles));
  await writeFile(join(dir, "review.md"), reviewMarkdown(batch, nowInD1));
}

export async function readBatch(dir: string): Promise<Batch> {
  const batch = JSON.parse(await readFile(join(dir, "batch.json"), "utf8")) as Batch;
  return { ...batch, refresh: batch.refresh ?? [] }; // a batch built before #144 has none
}

function toCsv(puzzles: readonly Puzzle[]): string {
  const columns = ["pack", "answer", "hint", "about", "source", "sitelinks", "year"] as const;
  const rows = puzzles.map((p) => columns.map((c) => csvCell(p[c])).join(","));
  return [columns.join(","), ...rows].join("\n") + "\n";
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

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
export function thresholdsTable(packs: Record<string, PackInfo>): string {
  const rows = Object.entries(packs).map(([pack, info]) => {
    const counts = Object.entries(info.available).map(([threshold, n]) => `≥${threshold}: **${n}**`);
    return `| ${pack} | ${info.fetched} (≥ floor) | ${counts.join(" · ")} | ${info.threshold} |`;
  });
  return ["| Pack | Items fetched | New puzzles by sitelinks threshold | Batch threshold |", "|---|---|---|---|", ...rows].join("\n");
}

function newPuzzlesSection(pack: string, puzzles: Puzzle[], nowInD1: ReadonlySet<string>): string[] {
  const line = (p: Puzzle) =>
    `${nowInD1.has(p.source) ? "=" : "+"} ${p.answer}  —  ${p.hint}${p.about ? `  ·  ${p.about}` : ""}  [${qid(p.source)}, ${p.sitelinks}]`;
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
    ...rejects.map((r) => `| ${cell(r.label)} | ${cell(r.reason)} | [${qid(r.source)}](https://www.wikidata.org/wiki/${qid(r.source)}) | ${r.sitelinks} |`),
  ];
}

const ofPack = <T extends { pack: string }>(list: readonly T[], pack: string) => list.filter((x) => x.pack === pack);
/** "wikidata:Q42" → "Q42". */
const qid = (source: string) => source.slice("wikidata:".length);
/** A markdown table cell. */
const cell = (text: string) => text.replaceAll("|", "\\|");

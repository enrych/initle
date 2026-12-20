// A batch on disk (#104): batch.json (what publish reads), batch.csv (for a spreadsheet) and review.md (what's new per
// pack as a diff, the counts at each threshold, and every reject with its reason).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Puzzle, Reject } from "./pipeline";

export type PackInfo = {
  threshold: number;
  limit: number | null;
  /** New puzzles available at each reported threshold (no limit). */
  available: Record<string, number>;
  /** Items fetched (at the cache floor) and when. */
  fetched: number;
  fetchedAt: string;
};

export type Batch = { name: string; createdAt: string; packs: Record<string, PackInfo>; puzzles: Puzzle[]; rejects: Reject[] };

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const md = (s: string) => s.replaceAll("|", "\\|");
const link = (source: string) => `[${source.slice(9)}](https://www.wikidata.org/wiki/${source.slice(9)})`;

export function toCsv(puzzles: readonly Puzzle[]): string {
  const cols = ["pack", "answer", "hint", "about", "source", "sitelinks", "year"] as const;
  return [cols.join(","), ...puzzles.map((p) => cols.map((c) => csvCell(p[c])).join(","))].join("\n") + "\n";
}

/** The counts table: pack, then new puzzles at each of its thresholds. */
export function thresholdsTable(packs: Record<string, PackInfo>): string {
  const rows = Object.entries(packs).map(([pack, info]) => {
    const cells = Object.entries(info.available).map(([t, n]) => `≥${t}: **${n}**`);
    return `| ${pack} | ${info.fetched} (≥ floor) | ${cells.join(" · ")} | ${info.threshold} |`;
  });
  return ["| Pack | Items fetched | New puzzles by sitelinks threshold | Batch threshold |", "|---|---|---|---|", ...rows].join("\n");
}

/** review.md. `nowInD1`: sources found in D1 by a later review (already published since). */
export function reviewMarkdown(batch: Batch, nowInD1: ReadonlySet<string> = new Set()): string {
  const out = [
    `# Import batch ${batch.name}`,
    "",
    `Built ${batch.createdAt} from Wikidata (CC0). Nothing here is published: \`publish\` writes the SQL; the owner applies it.`,
    "",
    "## Counts",
    "",
    "| Pack | New in batch | Rejected (looked at) |",
    "|---|---|---|",
    ...Object.keys(batch.packs).map((pack) => `| ${pack} | ${batch.puzzles.filter((p) => p.pack === pack).length} | ${batch.rejects.filter((r) => r.pack === pack).length} |`),
    "",
    "## Thresholds",
    "",
    thresholdsTable(batch.packs),
  ];
  if (nowInD1.size) out.push("", `**${nowInD1.size} puzzles of this batch are in D1 now** (marked \`=\` below): publish refuses the batch until they're removed.`);
  for (const pack of Object.keys(batch.packs)) {
    const puzzles = batch.puzzles.filter((p) => p.pack === pack);
    out.push("", `## ${pack}: what's new (${puzzles.length})`, "", "```diff");
    for (const p of puzzles) out.push(`${nowInD1.has(p.source) ? "=" : "+"} ${p.answer}  —  ${p.hint}${p.about ? `  ·  ${p.about}` : ""}  [${p.source.slice(9)}, ${p.sitelinks}]`);
    out.push("```");
    const rejects = batch.rejects.filter((r) => r.pack === pack);
    if (rejects.length) {
      const reasons = new Map<string, number>();
      for (const r of rejects) {
        const why = r.reason.replace(/ \(.*\)$/, "");
        reasons.set(why, (reasons.get(why) ?? 0) + 1);
      }
      out.push("", `### ${pack}: rejected (${rejects.length})`, "", [...reasons].map(([why, n]) => `${why}: ${n}`).join(" · "), "");
      out.push("| Title | Reason | Item | Sitelinks |", "|---|---|---|---|");
      for (const r of rejects) out.push(`| ${md(r.label)} | ${md(r.reason)} | ${link(r.source)} | ${r.sitelinks} |`);
    }
  }
  return out.join("\n") + "\n";
}

export async function writeBatch(dir: string, batch: Batch, nowInD1?: ReadonlySet<string>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "batch.json"), JSON.stringify(batch, null, 2) + "\n");
  await writeFile(join(dir, "batch.csv"), toCsv(batch.puzzles));
  await writeFile(join(dir, "review.md"), reviewMarkdown(batch, nowInD1));
}

export async function readBatch(dir: string): Promise<Batch> {
  return JSON.parse(await readFile(join(dir, "batch.json"), "utf8")) as Batch;
}

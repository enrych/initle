import type { Puzzle } from "./batch";

const COLUMNS = ["pack", "answer", "hint", "about", "source", "sitelinks", "year"] as const;

/** The batch's puzzles as CSV, for a spreadsheet. */
export function batchCsv(puzzles: readonly Puzzle[]): string {
  const rows = puzzles.map((p) => COLUMNS.map((c) => csvCell(p[c])).join(","));
  return [COLUMNS.join(","), ...rows].join("\n") + "\n";
}

function csvCell(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

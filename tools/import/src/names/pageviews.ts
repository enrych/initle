// An entity's wikipedia_views: its English Wikipedia views by people (not bots) over the twelve months before the import, from
// Wikimedia's monthly "pageview complete" dumps (https://dumps.wikimedia.org/other/pageview_complete/readme.html).
// Each month's file (about 4.5 GB, every wiki) is downloaded, cut to English Wikipedia's views per page id, and
// dropped: the cut (under 100 MB) is what's cached.
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { access, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { type Download, downloadAll, type Host } from "./download";

/** Fields of a line, counted from 1 as awk does: "en.wikipedia <title> <page id> <access> <daily total> <hourly>". */
const PAGE_ID_FIELD = 3;
const VIEWS_FIELD = 5;
const MONTHS_A_YEAR = 12;
// Each cut is a bzip2 (one core) and an awk holding every page id of the month (about 2 GB).
const CUTS_AT_ONCE = 4;
const VIEWS_FILE = "views.tsv.gz";

/** The twelve months before `month` (YYYY-MM), oldest first. */
export function yearBefore(month: string): string[] {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return Array.from({ length: MONTHS_A_YEAR }, (_, i) => new Date(Date.UTC(year, number - 1 - MONTHS_A_YEAR + i, 1)).toISOString().slice(0, 7));
}

/** Download and cut each month not cached yet; the cuts run while the other months still download. */
export async function fetchPageviews(cacheDir: string, months: readonly string[], hosts: readonly Host[]): Promise<void> {
  const missing = [];
  for (const month of months) if (!(await exists(viewsFile(cacheDir, month)))) missing.push(month);
  const lanes: Promise<void>[] = Array.from({ length: CUTS_AT_ONCE }, () => Promise.resolve());
  let next = 0;
  await downloadAll(
    missing.map((month) => monthDownload(cacheDir, month)),
    hosts,
    (download) => {
      const lane = next++ % CUTS_AT_ONCE;
      lanes[lane] = lanes[lane]!.then(() => cutMonth(download.file));
    },
  );
  await Promise.all(lanes);
}

/** Each of these pages' views in each of the months, in month order; a page with none has zeros. */
export async function readMonthlyViews(cacheDir: string, months: readonly string[], pageIds: readonly number[]): Promise<(pageId: number) => Uint32Array> {
  const index = new Map(pageIds.map((pageId, i) => [pageId, i]));
  const views = new Uint32Array(pageIds.length * months.length);
  for (const [m, month] of months.entries()) {
    const lines = createInterface({ input: createReadStream(viewsFile(cacheDir, month)).pipe(createGunzip()), crlfDelay: Infinity });
    for await (const line of lines) {
      const tab = line.indexOf("\t");
      const i = index.get(Number(line.slice(0, tab)));
      if (i !== undefined) views[i * months.length + m] = Number(line.slice(tab + 1));
    }
  }
  const none = new Uint32Array(months.length);
  return (pageId) => {
    const i = index.get(pageId);
    return i === undefined ? none : views.subarray(i * months.length, (i + 1) * months.length);
  };
}

/**
 * A year's views from twelve months': twelve times the median month, so one month's news or a burst of bots that
 * Wikimedia didn't flag doesn't make a name famous for the year.
 */
export function yearlyViews(monthly: readonly number[]): number {
  const sorted = [...monthly].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(middle)]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return Math.round(median * monthly.length);
}

function monthDownload(cacheDir: string, month: string): Download {
  return { path: `${month.slice(0, 4)}/${month}/pageviews-${month.replace("-", "")}-user.bz2`, file: join(monthDir(cacheDir, month), "user.bz2") };
}

/**
 * A month's English Wikipedia views per page id, then the month's file deleted. Views with no page id (some app views)
 * are dropped. The system's bzip2, grep and awk do it: tens of millions of page ids, more than a JavaScript Map holds.
 */
async function cutMonth(file: string): Promise<void> {
  const out = join(dirname(file), VIEWS_FILE);
  const part = `${out}.part`;
  const sum = `$${PAGE_ID_FIELD} ~ /^[0-9]+$/ { views[$${PAGE_ID_FIELD}] += $${VIEWS_FIELD} } END { for (id in views) print id "\\t" views[id] }`;
  const script = `bzip2 -dc "$1" | grep -a '^en\\.wikipedia ' | LC_ALL=C awk '${sum}' | gzip > "$2"`;
  const cut = spawn("bash", ["-o", "pipefail", "-c", script, "cut", file, part], { stdio: ["ignore", "inherit", "inherit"] });
  const exitCode = await new Promise<number | null>((resolve) => cut.on("close", resolve));
  if (exitCode !== 0) throw new Error(`Cutting ${file} failed (exit ${exitCode}).`);
  await rename(part, out);
  await unlink(file);
  console.log(`  ${out}: cut`);
}

const monthDir = (cacheDir: string, month: string) => join(cacheDir, `pageviews-${month}`);
const viewsFile = (cacheDir: string, month: string) => join(monthDir(cacheDir, month), VIEWS_FILE);

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

// Fetch: everything a build reads, cached under tools/import/.cache, each source in its own directory. Run again, it
// fetches only what's missing. Downloaded files are data, read by the import, never run.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fetchWordLists } from "./common-words";
import { type Download, downloadAll, type Host } from "./download";
import { fetchPageviews, yearBefore } from "./pageviews";
import { fetchClasses } from "./wikidata-classes";
import { fetchTickers } from "./stock-tickers";
import { fetchEntityClassSubclasses } from "./item-entity-classes";
import { DUMP_TABLES, dumpFile } from "./wikipedia-dump";

export const CACHE_DIR = join(import.meta.dirname, "..", "..", ".cache");
const RUN_FILE = join(CACHE_DIR, "names-run.json");
export const WORD_LIST_DIR = join(CACHE_DIR, "word-lists");

// The official host takes two connections from one client; mirror.accum.se (an official mirror) takes three more.
const ENWIKI_HOSTS: Host[] = [
  { base: "https://dumps.wikimedia.org/enwiki", connections: 2 },
  { base: "https://mirror.accum.se/mirror/wikimedia.org/dumps/enwiki", connections: 3 },
];
const PAGEVIEW_HOSTS: Host[] = [
  { base: "https://dumps.wikimedia.org/other/pageview_complete/monthly", connections: 2 },
  { base: "https://mirror.accum.se/mirror/wikimedia.org/other/pageview_complete/monthly", connections: 3 },
];

/** What a build reads: the English Wikipedia dump's date (YYYYMMDD), the day Wikidata was asked, the months of views. */
export type NamesRun = { dumpDate: string; wikidataDate: string; months: string[] };

export async function fetchStep({ dumpDate, today }: { dumpDate: string; today: string }): Promise<void> {
  const run: NamesRun = { dumpDate, wikidataDate: today, months: yearBefore(`${dumpDate.slice(0, 4)}-${dumpDate.slice(4, 6)}`) };
  console.log(`English Wikipedia dump of ${dumpDate}…`);
  await downloadAll(DUMP_TABLES.map((table) => dumpDownload(dumpDate, table)), ENWIKI_HOSTS, () => {});
  console.log(`Wikidata classes, as of ${today}…`);
  await fetchClasses(wikidataDir(run));
  await fetchEntityClassSubclasses(wikidataDir(run));
  await fetchTickers(wikidataDir(run));
  console.log("The word lists (common words)…");
  await fetchWordLists(WORD_LIST_DIR);
  console.log(`Page views, ${run.months[0]} to ${run.months.at(-1)}…`);
  await fetchPageviews(CACHE_DIR, run.months, PAGEVIEW_HOSTS);
  await writeFile(RUN_FILE, JSON.stringify(run, null, 2));
}

export async function readRun(): Promise<NamesRun> {
  return JSON.parse(await readFile(RUN_FILE, "utf8")) as NamesRun;
}

export const enwikiDir = (run: NamesRun) => join(CACHE_DIR, `enwiki-${run.dumpDate}`);
export const wikidataDir = (run: NamesRun) => join(CACHE_DIR, `wikidata-${run.wikidataDate}`);

function dumpDownload(dumpDate: string, table: (typeof DUMP_TABLES)[number]): Download {
  const file = dumpFile(join(CACHE_DIR, `enwiki-${dumpDate}`), table);
  return { path: `${dumpDate}/enwiki-${dumpDate}-${table}.sql.gz`, file };
}

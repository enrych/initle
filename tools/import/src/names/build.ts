// Build: the names index from what fetch cached, as a batch directory: SQL files of at most NAMES_PER_FILE names
// (publish applies them in order), every name as one JSON line (the seed is picked from them), and review.md.
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { announceReads, type Database, type PuzzleInD1, readPuzzles } from "../d1";
import { isAliasRedirect } from "./alias-redirects";
import { ALLOWED_CLASSES } from "./classes";
import { CACHE_DIR, enwikiDir, type NamesRun, readRun, wikidataDir } from "./fetch";
import { type IndexedName, indexName } from "./indexed-name";
import { namesSql } from "./names-sql";
import { readMonthlyViews, yearlyViews } from "./pageviews";
import { type BuildReport, reviewMarkdown } from "./review";
import { readBracketLabels, readNameItems } from "./wikidata-classes";
import { type Article, readArticles } from "./wikipedia-dump";

// About 30 MB of SQL a file: wrangler uploads each to D1's import, which takes up to 5 GB.
const NAMES_PER_FILE = 100_000;
export const NAMES_FILE = "names.jsonl.gz";

/** A name with the allowed classes its item is an instance of (indexes in ALLOWED_CLASSES). */
export type BuiltName = IndexedName & { classes: number[] };

export async function buildStep({ out, db }: { out?: string; db: Database }): Promise<void> {
  const run = await readRun();
  announceReads(db);
  const puzzles = await readPuzzles(db);
  const dir = out ?? join(CACHE_DIR, "..", "batches", `names-${run.dumpDate}`);
  const nameItems = await readNameItems(wikidataDir(run));
  console.log(`${nameItems.size} Wikidata items are names; reading the English Wikipedia dump…`);
  const articles = await readArticles(enwikiDir(run), new Set(nameItems.keys()));
  console.log(`${articles.length} articles; reading page views…`);
  const fame = await readFame(run, articles);
  const labels = await readBracketLabels(wikidataDir(run));
  const built = buildNames(articles, nameItems, labels, fame);
  await writeBatch(dir, built, reviewMarkdown(reportOf(run, articles, built, puzzles)));
}

/** Each article's views over the year, its redirects' views included (a view of a redirect is a view of it). */
async function readFame(run: NamesRun, articles: readonly Article[]): Promise<Map<number, number>> {
  const pagesOf = (article: Article) => [article.pageId, ...article.redirects.map((r) => r.pageId)];
  const viewsOf = await readMonthlyViews(CACHE_DIR, run.months, articles.flatMap(pagesOf));
  const fame = new Map<number, number>();
  for (const article of articles) {
    const monthly = run.months.map(() => 0);
    for (const pageId of pagesOf(article)) viewsOf(pageId).forEach((views, m) => (monthly[m]! += views));
    fame.set(article.pageId, yearlyViews(monthly));
  }
  return fame;
}

function buildNames(articles: readonly Article[], nameItems: ReadonlyMap<number, number[]>, labels: ReadonlyMap<number, string>, fame: ReadonlyMap<number, number>): BuiltName[] {
  const built: BuiltName[] = [];
  for (const article of articles) {
    const aliases = article.redirects.filter((r) => isAliasRedirect(r.categories)).map((r) => r.title);
    const name = indexName({ wikidataId: article.item, title: article.title, label: labels.get(article.item) ?? null, aliases, fame: fame.get(article.pageId)! });
    if (name) built.push({ ...name, classes: nameItems.get(article.item)! });
  }
  return built.sort((a, b) => a.wikidataId - b.wikidataId);
}

function reportOf(run: NamesRun, articles: readonly Article[], built: readonly BuiltName[], puzzles: readonly PuzzleInD1[]): BuildReport {
  return {
    run,
    articles: articles.length,
    redirects: articles.reduce((sum, a) => sum + a.redirects.length, 0),
    aliases: articles.reduce((sum, a) => sum + a.redirects.filter((r) => isAliasRedirect(r.categories)).length, 0),
    names: built,
    classes: ALLOWED_CLASSES,
    puzzles,
  };
}

async function writeBatch(dir: string, built: readonly BuiltName[], review: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const files = [];
  for (let i = 0; i < built.length; i += NAMES_PER_FILE) {
    const file = join(dir, `names-${String(files.length + 1).padStart(3, "0")}.sql`);
    await writeFile(file, namesSql(built.slice(i, i + NAMES_PER_FILE)).join("\n") + "\n");
    files.push(file);
  }
  await pipeline(
    built.map((name) => `${JSON.stringify(name)}\n`),
    createGzip(),
    createWriteStream(join(dir, NAMES_FILE)),
  );
  await writeFile(join(dir, "review.md"), review);
  console.log(`Wrote ${dir}: ${built.length} names in ${files.length} SQL files, and review.md.`);
}

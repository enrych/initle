// Build: the names index from what fetch cached, as a batch directory: SQL files of at most NAMES_PER_FILE names
// (publish applies them in order), every name as one JSON line (the seed is picked from them), and review.md.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { createGunzip, createGzip } from "node:zlib";
import { announceReads, type Database, type PuzzleInD1, readPuzzles } from "../d1";
import { applyCommonWordRule, kindFameOf, type OrdinaryWords, readDictionary } from "./common-words";
import { isAliasRedirect } from "./alias-redirects";
import { ALLOWED_CLASSES } from "./classes";
import { CACHE_DIR, enwikiDir, type NamesRun, readRun, WORD_LIST_DIR, wikidataDir } from "./fetch";
import { type IndexedName, indexName } from "./indexed-name";
import { namesSql } from "./names-sql";
import { readMonthlyViews, yearlyViews } from "./pageviews";
import { type BuildReport, reviewMarkdown } from "./review";
import { readBracketLabels, readKinds, readNameItems, readWikidataAliases } from "./wikidata-classes";
import { type Article, readArticles } from "./wikipedia-dump";

// About 30 MB of SQL a file: wrangler uploads each to D1's import, which takes up to 5 GB.
const NAMES_PER_FILE = 100_000;
const NAMES_FILE = "names.jsonl.gz";

/** A name with the allowed classes its item is an instance of (indexes in ALLOWED_CLASSES). */
export type BuiltName = IndexedName & { classes: number[] };

export async function buildStep({ out, db, wellKnownFame }: { out?: string; db: Database; wellKnownFame: number }): Promise<void> {
  const run = await readRun();
  announceReads(db);
  const puzzles = await readPuzzles(db);
  const dir = out ?? join(CACHE_DIR, "..", "batches", `names-${run.dumpDate}`);
  const kinds = await readKinds(wikidataDir(run));
  const nameItems = await readNameItems(wikidataDir(run), kinds);
  console.log(`${nameItems.size} Wikidata items are names, ${kinds.size} are kinds; reading the English Wikipedia dump…`);
  const articles = await readArticles(enwikiDir(run), new Set([...nameItems.keys(), ...kinds]));
  console.log(`${articles.length} articles; reading page views…`);
  const fame = await readFame(run, articles);
  const nameArticles = articles.filter((article) => nameItems.has(article.item));
  const rules = await readRules(run, nameArticles, articles.filter((article) => kinds.has(article.item)), fame, wellKnownFame);
  const { built, report } = buildNames(nameArticles, nameItems, fame, rules);
  await writeBatch(dir, built, reviewMarkdown({ ...reportOf(run, nameArticles, built, puzzles), ...report }));
}

/** Every name of a batch, as build wrote it. */
export async function* readBuiltNames(dir: string): AsyncGenerator<BuiltName> {
  for await (const line of createInterface({ input: createReadStream(join(dir, NAMES_FILE)).pipe(createGunzip()), crlfDelay: Infinity })) yield JSON.parse(line) as BuiltName;
}

/** What decides a name's display and spellings beyond its article. */
type NameRules = {
  labels: ReadonlyMap<number, string>;
  wikidataAliases: ReadonlyMap<number, string[]>;
  ordinaryWords: OrdinaryWords;
  wellKnownFame: number;
};

async function readRules(
  run: NamesRun,
  nameArticles: readonly Article[],
  kindArticles: readonly Article[],
  fame: ReadonlyMap<number, number>,
  wellKnownFame: number,
): Promise<NameRules> {
  const kinds = kindArticles.map((article) => ({ title: article.title, redirects: article.redirects.map((r) => r.title), fame: fame.get(article.pageId)! }));
  const dictionary = await readDictionary(WORD_LIST_DIR);
  return {
    labels: await readBracketLabels(wikidataDir(run)),
    wikidataAliases: await readWikidataAliases(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    ordinaryWords: { dictionary, kindFame: kindFameOf(kinds, dictionary) },
    wellKnownFame,
  };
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

function buildNames(articles: readonly Article[], nameItems: ReadonlyMap<number, number[]>, fame: ReadonlyMap<number, number>, rules: NameRules) {
  const built: BuiltName[] = [];
  const report: Pick<BuildReport, "commonWords" | "wikidataAliases"> = { commonWords: { blocked: [], keptForFame: [], namesLeftOut: 0 }, wikidataAliases: [] };
  for (const article of articles) {
    const source = {
      wikidataId: article.item,
      title: article.title,
      label: rules.labels.get(article.item) ?? null,
      aliases: article.redirects.filter((r) => isAliasRedirect(r.categories)).map((r) => r.title),
      fame: fame.get(article.pageId)!,
    };
    const fromWikipedia = indexName(source);
    if (!fromWikipedia) continue;
    const name = indexName({ ...source, aliases: [...source.aliases, ...(rules.wikidataAliases.get(article.item) ?? [])] })!;
    const fromWikipediaKeys = new Set(fromWikipedia.spellings.map((s) => s.matchKey));
    report.wikidataAliases.push(...name.spellings.filter((s) => !fromWikipediaKeys.has(s.matchKey)).map((s) => `${s.matchKey} (${name.name})`));
    const verdict = applyCommonWordRule(name, rules.ordinaryWords, rules.wellKnownFame);
    report.commonWords.blocked.push(...verdict.blocked.map((word) => `${word} (${name.name})`));
    report.commonWords.keptForFame.push(...verdict.keptForFame.map((word) => `${word} (${name.name})`));
    if (verdict.kept) built.push({ ...verdict.kept, classes: nameItems.get(article.item)! });
    else report.commonWords.namesLeftOut++;
  }
  return { built: built.sort((a, b) => a.wikidataId - b.wikidataId), report };
}

function reportOf(run: NamesRun, articles: readonly Article[], built: readonly BuiltName[], puzzles: readonly PuzzleInD1[]) {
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

/** A batch is written whole: an earlier build's files (one more SQL file, publish's record of applied files) go first. */
async function writeBatch(dir: string, built: readonly BuiltName[], review: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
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

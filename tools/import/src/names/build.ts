// Build: the names index from what fetch cached, as a batch directory: SQL files of at most NAMES_PER_FILE names
// (publish applies them in order), every name as one JSON line (the seed is picked from them), and review.md.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { createGunzip, createGzip } from "node:zlib";
import { announceReads, type Database, type PuzzleInD1, readPuzzles } from "../d1";
import { matchKey } from "@initle/core";
import { ALLOWED_WORDS } from "./allowed-words";
import { type CommonWord, type OrdinaryWords, readCommonWords, titlesOf, type WordMeaning } from "./common-words";
import { DENIED_SPELLINGS, type SpellingOfName } from "./denied-spellings";
import { isAliasRedirect } from "./alias-redirects";
import { ALLOWED_CLASSES } from "./classes";
import { CACHE_DIR, enwikiDir, type NamesRun, readRun, WORD_LIST_DIR, wikidataDir } from "./fetch";
import { displayNameOf, emptyVerdicts, type IndexedName, indexName, isPrimaryTitle, type NameSource, type SpellingRules, type SpellingVerdicts } from "./indexed-name";
import { namesSql } from "./names-sql";
import { readMonthlyViews, yearlyViews } from "./pageviews";
import { type BuildReport, reviewMarkdown } from "./review";
import { readTickers } from "./stock-tickers";
import { withoutOthersTitles } from "./title-owners";
import { type ItemFacts, readFacts } from "./wikidata-facts";
import { readBracketLabels, readKinds, readNameItems, readWikidataAliases } from "./wikidata-classes";
import { type Article, readArticles, readTitlePages, type Redirect, type TitlePages } from "./wikipedia-dump";

// About 30 MB of SQL a file: wrangler uploads each to D1's import, which takes up to 5 GB.
const NAMES_PER_FILE = 100_000;
const NAMES_FILE = "names.jsonl.gz";
const SQL_FILE = /^names-\d+\.sql$/;
// Publish's records of the files applied to each database (publish.ts).
const APPLIED_FILE = /^applied-.*\.txt$/;

/** A name with the allowed classes its item is an instance of (indexes in ALLOWED_CLASSES). */
export type BuiltName = IndexedName & { classes: number[] };

export async function buildStep({ out, db }: { out?: string; db: Database }): Promise<void> {
  const run = await readRun();
  announceReads(db);
  const puzzles = await readPuzzles(db);
  const dir = out ?? join(CACHE_DIR, "..", "batches", `names-${run.dumpDate}`);
  const kinds = await readKinds(wikidataDir(run));
  const { items: nameItems, byProperNameClass } = await readNameItems(wikidataDir(run), kinds);
  const commonWords = await readCommonWords(WORD_LIST_DIR);
  console.log(`${nameItems.size} Wikidata items are names; ${commonWords.size} common words; reading the English Wikipedia dump…`);
  const wordPages = await readWordPages(run, commonWords);
  const wordItems = [...wordPages.pages.values()].flatMap((page) => (page.item === null ? [] : [page.item]));
  const articles = await readArticles(enwikiDir(run), new Set([...nameItems.keys(), ...wordItems]));
  console.log(`${articles.length} articles; reading page views…`);
  const views = await readViews(run, articles);
  const fameOfItem = new Map(articles.map((article) => [article.item, views.fame.get(article.pageId)!]));
  const nameArticles = articles.filter((article) => nameItems.has(article.item));
  const rules = await readRules(run, nameArticles, ordinaryWords(commonWords, wordPages, fameOfItem, nameItems));
  const { built, report } = buildNames(nameArticles, nameItems, views, rules);
  const owned = withoutOthersTitles(built, new Set(nameArticles.filter((a) => isPrimaryTitle(a.title, rules.labels.get(a.item) ?? null)).map((a) => a.item)));
  const byProperName = owned.names.filter((name) => byProperNameClass.has(name.wikidataId));
  const spellingRules = { ...report.spellingRules, namesLeftOut: report.spellingRules.namesLeftOut + owned.namesLeftOut };
  const extras = { ...report, spellingRules, takenByTitles: owned.taken, byProperName };
  await writeBatch(dir, owned.names, reviewMarkdown({ ...reportOf(run, nameArticles, owned.names, puzzles), ...extras }));
}

/** Every name of a batch, as build wrote it. */
export async function* readBuiltNames(dir: string): AsyncGenerator<BuiltName> {
  for await (const line of createInterface({ input: createReadStream(join(dir, NAMES_FILE)).pipe(createGunzip()), crlfDelay: Infinity })) yield JSON.parse(line) as BuiltName;
}

/** The pages of each common word's title (by the word's match key), and each page's views over the year. */
type WordPages = { pages: Map<string, TitlePages>; views: Map<number, number> };

/** Each common word's pages: of its own title, else of its singular or plural. */
async function readWordPages(run: NamesRun, commonWords: ReadonlyMap<string, CommonWord>): Promise<WordPages> {
  const titlePages = await readTitlePages(enwikiDir(run), new Set([...commonWords.values()].flatMap((common) => titlesOf(common.word))));
  const pages = new Map<string, TitlePages>();
  for (const [key, { word }] of commonWords) {
    const found = titlesOf(word).map((title) => titlePages.get(title)).find((page) => page !== undefined);
    if (found) pages.set(key, found);
  }
  const pageIds = [...new Set([...pages.values()].flatMap((page) => page.pageIds))];
  const viewsOf = await readMonthlyViews(CACHE_DIR, run.months, pageIds);
  return { pages, views: new Map(pageIds.map((pageId) => [pageId, yearlyViews([...viewsOf(pageId)])])) };
}

function ordinaryWords(commonWords: ReadonlyMap<string, CommonWord>, wordPages: WordPages, fameOfItem: ReadonlyMap<number, number>, nameItems: ReadonlyMap<number, unknown>): OrdinaryWords {
  const meanings = new Map<string, WordMeaning>();
  for (const [key, page] of wordPages.pages) {
    const articleFame = page.item === null ? 0 : (fameOfItem.get(page.item) ?? 0);
    const fame = Math.max(articleFame, ...page.pageIds.map((pageId) => wordPages.views.get(pageId) ?? 0));
    meanings.set(key, { item: page.item, fame, isName: page.item !== null && nameItems.has(page.item) });
  }
  return { common: new Map([...commonWords].map(([key, common]) => [key, common.rank])), meanings };
}

/** What decides a name's display and spellings beyond its article. */
type NameRules = { labels: ReadonlyMap<number, string>; wikidataAliases: ReadonlyMap<number, string[]>; facts: ReadonlyMap<number, ItemFacts>; spellings: SpellingRules };

async function readRules(run: NamesRun, nameArticles: readonly Article[], words: OrdinaryWords): Promise<NameRules> {
  return {
    labels: await readBracketLabels(wikidataDir(run)),
    wikidataAliases: await readWikidataAliases(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    facts: await readFacts(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    spellings: {
      words,
      denied: byName(DENIED_SPELLINGS),
      allowedWords: byName(ALLOWED_WORDS),
      tickers: await readTickers(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    },
  };
}

/** Each name's spellings in the list, by match key. */
function byName(spellings: readonly SpellingOfName[]): Map<number, Set<string>> {
  const keys = new Map<number, Set<string>>();
  for (const { wikidataId, spelling } of spellings) keys.set(wikidataId, new Set([...(keys.get(wikidataId) ?? []), matchKey(spelling)]));
  return keys;
}

/** Each article's fame, its most viewed redirect, and its alias redirects best known first. */
type ArticleViews = { fame: Map<number, number>; mainRedirects: Map<number, string>; aliases: Map<number, string[]>; redirectViews: Map<number, ReadonlyMap<string, number>> };

/** Each article's views over the year, its redirects' views included (a view of a redirect is a view of it). */
async function readViews(run: NamesRun, articles: readonly Article[]): Promise<ArticleViews> {
  const pagesOf = (article: Article) => [article.pageId, ...article.redirects.map((r) => r.pageId)];
  const viewsOf = await readMonthlyViews(CACHE_DIR, run.months, articles.flatMap(pagesOf));
  const views: ArticleViews = { fame: new Map(), mainRedirects: new Map(), aliases: new Map(), redirectViews: new Map() };
  for (const article of articles) {
    const monthly = run.months.map(() => 0);
    for (const pageId of pagesOf(article)) viewsOf(pageId).forEach((pageViews, m) => (monthly[m]! += pageViews));
    views.fame.set(article.pageId, yearlyViews(monthly));
    const redirects = byViews(article.redirects, (redirect) => yearlyViews([...viewsOf(redirect.pageId)]));
    if (redirects[0] && redirects[0].views > 0) views.mainRedirects.set(article.pageId, redirects[0].redirect.title);
    views.aliases.set(article.pageId, redirects.filter(({ redirect }) => isAliasRedirect(redirect.categories)).map(({ redirect }) => redirect.title));
    views.redirectViews.set(article.pageId, viewsByMatchKey(redirects));
  }
  return views;
}

/**
 * Each viewed redirect's views by its match key, the most viewed where two share one. A redirect without views is left
 * out, as a spelling reads a missing key as 0, and an article with none shares one empty map: five million articles'
 * maps otherwise outgrow the build's heap.
 */
function viewsByMatchKey(redirects: readonly { redirect: Redirect; views: number }[]): ReadonlyMap<string, number> {
  const byKey = new Map<string, number>();
  for (const { redirect, views } of redirects) {
    if (views === 0) break;
    const key = matchKey(displayNameOf(redirect.title, null));
    if (!byKey.has(key)) byKey.set(key, views);
  }
  return byKey.size ? byKey : NO_REDIRECT_VIEWS;
}

const NO_REDIRECT_VIEWS: ReadonlyMap<string, number> = new Map();

/** Redirects with their views, most viewed first; equal views keep the dump's order, so every build agrees. */
function byViews(redirects: readonly Redirect[], viewsOf: (redirect: Redirect) => number): { redirect: Redirect; views: number }[] {
  return redirects.map((redirect) => ({ redirect, views: viewsOf(redirect) })).sort((a, b) => b.views - a.views);
}

function buildNames(articles: readonly Article[], nameItems: ReadonlyMap<number, number[]>, views: ArticleViews, rules: NameRules) {
  const built: BuiltName[] = [];
  const report: Pick<BuildReport, "spellingRules" | "wikidataAliases" | "blockedWords"> = { spellingRules: { ...emptyVerdicts(), namesLeftOut: 0 }, wikidataAliases: [], blockedWords: [] };
  for (const article of articles) {
    const source: NameSource = {
      wikidataId: article.item,
      title: article.title,
      details: { description: article.description, ...rules.facts.get(article.item)! },
      label: rules.labels.get(article.item) ?? null,
      aliases: views.aliases.get(article.pageId)!,
      mainRedirect: views.mainRedirects.get(article.pageId) ?? null,
      fame: views.fame.get(article.pageId)!,
      redirectViews: views.redirectViews.get(article.pageId)!,
    };
    const result = indexName({ ...source, aliases: [...source.aliases, ...(rules.wikidataAliases.get(article.item) ?? [])] }, rules.spellings);
    if (!result) continue;
    addVerdicts(report.spellingRules, result.verdicts, result.name);
    report.blockedWords.push(...result.verdicts.blocked.map((key) => ({ label: `${key} (${result.name})`, fame: source.fame })));
    if (!result.kept) {
      report.spellingRules.namesLeftOut++;
      continue;
    }
    report.wikidataAliases.push(...spellingsAddedBy(result.kept, indexName(source, rules.spellings)?.kept ?? null));
    built.push({ ...result.kept, classes: nameItems.get(article.item)! });
  }
  return { built: built.sort((a, b) => a.wikidataId - b.wikidataId), report };
}

/** The spellings Wikidata's aliases add to the name made from Wikipedia alone: "keanu (Keanu Reeves)". */
function spellingsAddedBy(name: IndexedName, fromWikipedia: IndexedName | null): string[] {
  const fromWikipediaKeys = new Set(fromWikipedia?.spellings.map((s) => s.matchKey));
  return name.spellings.filter((s) => !fromWikipediaKeys.has(s.matchKey)).map((s) => `${s.matchKey} (${name.name})`);
}

/** Adds a name's verdicts to the build's, each spelling with its name: "dog (Dog)". */
function addVerdicts(all: SpellingVerdicts, verdicts: SpellingVerdicts, name: string): void {
  for (const key of Object.keys(verdicts) as (keyof SpellingVerdicts)[]) all[key].push(...verdicts[key].map((spelling) => `${spelling} (${name})`));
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

/**
 * The SQL files written again from a build's names.jsonl.gz, after a change to how names are written (a schema
 * change): the batch's names unchanged, without the hour of a build. Publish's record of applied files goes too.
 */
export async function sqlStep(dir: string): Promise<void> {
  const built: BuiltName[] = [];
  for await (const name of readBuiltNames(dir)) built.push(name);
  for (const file of await readdir(dir)) if (SQL_FILE.test(file) || APPLIED_FILE.test(file)) await rm(join(dir, file));
  const files = await writeSqlFiles(dir, built);
  console.log(`Wrote ${dir}: ${built.length} names in ${files} SQL files.`);
}

/** A batch is written whole: an earlier build's files (one more SQL file, publish's record of applied files) go first. */
async function writeBatch(dir: string, built: readonly BuiltName[], review: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const files = await writeSqlFiles(dir, built);
  await pipeline(
    built.map((name) => `${JSON.stringify(name)}\n`),
    createGzip(),
    createWriteStream(join(dir, NAMES_FILE)),
  );
  await writeFile(join(dir, "review.md"), review);
  console.log(`Wrote ${dir}: ${built.length} names in ${files} SQL files, and review.md.`);
}

/** The names as SQL files of NAMES_PER_FILE names, applied in order; how many files. */
async function writeSqlFiles(dir: string, built: readonly BuiltName[]): Promise<number> {
  let files = 0;
  for (let i = 0; i < built.length; i += NAMES_PER_FILE) {
    files++;
    await writeFile(join(dir, `names-${String(files).padStart(3, "0")}.sql`), namesSql(built.slice(i, i + NAMES_PER_FILE)).join("\n") + "\n");
  }
  return files;
}

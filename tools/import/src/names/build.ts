// Build: the names data from what fetch cached, as a batch directory: SQL files of at most NAMES_PER_FILE entities
// (publish applies them in order), every entity as one JSON line (the seed is picked from them), and review.md.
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
import type { EntityClass } from "./entity-classes";
import { CACHE_DIR, enwikiDir, type NamesRun, readRun, WORD_LIST_DIR, wikidataDir } from "./fetch";
import { entitiesSql } from "./entities-sql";
import { emptyVerdicts, type EntityArticle, type IndexedEntity, indexEntity, isPrimaryTitle, type SpellingRules, type SpellingVerdicts } from "./indexed-entity";
import { readEntityClasses } from "./item-entity-classes";
import { ALLOWED_WIKIDATA_CLASSES } from "./name-wikidata-classes";
import { readMonthlyViews, yearlyViews } from "./pageviews";
import { type BuildReport, reviewMarkdown } from "./review";
import { readTickers } from "./stock-tickers";
import { withoutOthersTitles } from "./title-owners";
import { readBracketLabels, readClassItems, readNameItems, readWikidataAliases } from "./wikidata-classes";
import { type Article, readArticles, readTitlePages, type Redirect, type TitlePages } from "./wikipedia-dump";

// About 30 MB of SQL a file: wrangler uploads each to D1's import, which takes up to 5 GB.
const NAMES_PER_FILE = 100_000;
const NAMES_FILE = "names.jsonl.gz";
const SQL_FILE = /^names-\d+\.sql$/;
// Publish's records of the files applied to each database (publish.ts).
const APPLIED_FILE = /^applied-.*\.txt$/;

/** An entity with the allowed Wikidata classes its item is an instance of (indexes in ALLOWED_WIKIDATA_CLASSES). */
export type BuiltName = IndexedEntity & { wikidataClasses: number[] };

export async function buildStep({ out, db }: { out?: string; db: Database }): Promise<void> {
  const run = await readRun();
  announceReads(db);
  const puzzles = await readPuzzles(db);
  const dir = out ?? join(CACHE_DIR, "..", "batches", `names-${run.dumpDate}`);
  const classItems = await readClassItems(wikidataDir(run));
  const { items: nameItems, byProperNameClass } = await readNameItems(wikidataDir(run), classItems);
  const commonWords = await readCommonWords(WORD_LIST_DIR);
  console.log(`${nameItems.size} Wikidata items are names; ${commonWords.size} common words; reading the English Wikipedia dump…`);
  const wordPages = await readWordPages(run, commonWords);
  const wordItems = [...wordPages.pages.values()].flatMap((page) => (page.item === null ? [] : [page.item]));
  const articles = await readArticles(enwikiDir(run), new Set([...nameItems.keys(), ...wordItems]));
  console.log(`${articles.length} articles; reading page views…`);
  const views = await readViews(run, articles);
  const viewsOfItem = new Map(articles.map((article) => [article.item, views.ofArticle.get(article.pageId)!]));
  const nameArticles = articles.filter((article) => nameItems.has(article.item));
  const rules = await readRules(run, nameArticles, ordinaryWords(commonWords, wordPages, viewsOfItem, nameItems));
  const { built, report } = buildEntities(nameArticles, nameItems, views, rules);
  const owned = withoutOthersTitles(built, new Set(nameArticles.filter((a) => isPrimaryTitle(a.title, rules.labels.get(a.item) ?? null)).map((a) => a.item)));
  const byProperName = owned.entities.filter((entity) => byProperNameClass.has(entity.wikidataId));
  const spellingRules = { ...report.spellingRules, namesLeftOut: report.spellingRules.namesLeftOut + owned.entitiesLeftOut };
  const extras = { ...report, spellingRules, takenByTitles: owned.taken, byProperName };
  await writeBatch(dir, owned.entities, reviewMarkdown({ ...reportOf(run, nameArticles, owned.entities, puzzles), ...extras }));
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

function ordinaryWords(commonWords: ReadonlyMap<string, CommonWord>, wordPages: WordPages, viewsOfItem: ReadonlyMap<number, number>, nameItems: ReadonlyMap<number, unknown>): OrdinaryWords {
  const meanings = new Map<string, WordMeaning>();
  for (const [key, page] of wordPages.pages) {
    const articleViews = page.item === null ? 0 : (viewsOfItem.get(page.item) ?? 0);
    const views = Math.max(articleViews, ...page.pageIds.map((pageId) => wordPages.views.get(pageId) ?? 0));
    meanings.set(key, { item: page.item, views, isName: page.item !== null && nameItems.has(page.item) });
  }
  return { common: new Map([...commonWords].map(([key, common]) => [key, common.rank])), meanings };
}

/** What decides an entity's label, class and aliases beyond its article. */
type NameRules = { labels: ReadonlyMap<number, string>; wikidataAliases: ReadonlyMap<number, string[]>; entityClasses: ReadonlyMap<number, EntityClass>; spellings: SpellingRules };

async function readRules(run: NamesRun, nameArticles: readonly Article[], words: OrdinaryWords): Promise<NameRules> {
  return {
    labels: await readBracketLabels(wikidataDir(run)),
    wikidataAliases: await readWikidataAliases(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    entityClasses: await readEntityClasses(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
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

/** Each article's views over the year, its most viewed redirect, and its alias redirects best known first. */
type ArticleViews = { ofArticle: Map<number, number>; mainRedirects: Map<number, string>; aliases: Map<number, string[]> };

/** Each article's views over the year, its redirects' views included (a view of a redirect is a view of it). */
async function readViews(run: NamesRun, articles: readonly Article[]): Promise<ArticleViews> {
  const pagesOf = (article: Article) => [article.pageId, ...article.redirects.map((r) => r.pageId)];
  const viewsOf = await readMonthlyViews(CACHE_DIR, run.months, articles.flatMap(pagesOf));
  const views: ArticleViews = { ofArticle: new Map(), mainRedirects: new Map(), aliases: new Map() };
  for (const article of articles) {
    const monthly = run.months.map(() => 0);
    for (const pageId of pagesOf(article)) viewsOf(pageId).forEach((pageViews, m) => (monthly[m]! += pageViews));
    views.ofArticle.set(article.pageId, yearlyViews(monthly));
    const redirects = byViews(article.redirects, (redirect) => yearlyViews([...viewsOf(redirect.pageId)]));
    if (redirects[0] && redirects[0].views > 0) views.mainRedirects.set(article.pageId, redirects[0].redirect.title);
    views.aliases.set(article.pageId, redirects.filter(({ redirect }) => isAliasRedirect(redirect.categories)).map(({ redirect }) => redirect.title));
  }
  return views;
}

/** Redirects with their views, most viewed first; equal views keep the dump's order, so every build agrees. */
function byViews(redirects: readonly Redirect[], viewsOf: (redirect: Redirect) => number): { redirect: Redirect; views: number }[] {
  return redirects.map((redirect) => ({ redirect, views: viewsOf(redirect) })).sort((a, b) => b.views - a.views);
}

function buildEntities(articles: readonly Article[], nameItems: ReadonlyMap<number, number[]>, views: ArticleViews, rules: NameRules) {
  const built: BuiltName[] = [];
  const report: Pick<BuildReport, "spellingRules" | "wikidataAliases" | "blockedWords"> = { spellingRules: { ...emptyVerdicts(), namesLeftOut: 0 }, wikidataAliases: [], blockedWords: [] };
  for (const article of articles) {
    const fromWikipedia: EntityArticle = {
      wikidataId: article.item,
      title: article.title,
      description: article.description,
      entityClass: rules.entityClasses.get(article.item)!,
      wikidataLabel: rules.labels.get(article.item) ?? null,
      alternateNames: views.aliases.get(article.pageId)!,
      mainRedirect: views.mainRedirects.get(article.pageId) ?? null,
      wikipediaViews: views.ofArticle.get(article.pageId)!,
    };
    const result = indexEntity({ ...fromWikipedia, alternateNames: [...fromWikipedia.alternateNames, ...(rules.wikidataAliases.get(article.item) ?? [])] }, rules.spellings);
    if (!result) continue;
    addVerdicts(report.spellingRules, result.verdicts, result.label);
    report.blockedWords.push(...result.verdicts.blocked.map((key) => ({ label: `${key} (${result.label})`, views: fromWikipedia.wikipediaViews })));
    if (!result.kept) {
      report.spellingRules.namesLeftOut++;
      continue;
    }
    report.wikidataAliases.push(...spellingsAddedBy(result.kept, indexEntity(fromWikipedia, rules.spellings)?.kept ?? null));
    built.push({ ...result.kept, wikidataClasses: nameItems.get(article.item)! });
  }
  return { built: built.sort((a, b) => a.wikidataId - b.wikidataId), report };
}

/** The spellings Wikidata's aliases add to the entity made from Wikipedia alone: "keanu (Keanu Reeves)". */
function spellingsAddedBy(entity: IndexedEntity, fromWikipedia: IndexedEntity | null): string[] {
  const fromWikipediaKeys = new Set(fromWikipedia?.aliases.map((a) => a.matchKey));
  return entity.aliases.filter((a) => !fromWikipediaKeys.has(a.matchKey)).map((a) => `${a.matchKey} (${entity.label})`);
}

/** Adds an entity's verdicts to the build's, each spelling with its label: "dog (Dog)". */
function addVerdicts(all: SpellingVerdicts, verdicts: SpellingVerdicts, label: string): void {
  for (const key of Object.keys(verdicts) as (keyof SpellingVerdicts)[]) all[key].push(...verdicts[key].map((spelling) => `${spelling} (${label})`));
}

function reportOf(run: NamesRun, articles: readonly Article[], built: readonly BuiltName[], puzzles: readonly PuzzleInD1[]) {
  return {
    run,
    articles: articles.length,
    redirects: articles.reduce((sum, a) => sum + a.redirects.length, 0),
    aliases: articles.reduce((sum, a) => sum + a.redirects.filter((r) => isAliasRedirect(r.categories)).length, 0),
    names: built,
    wikidataClasses: ALLOWED_WIKIDATA_CLASSES,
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
    await writeFile(join(dir, `names-${String(files).padStart(3, "0")}.sql`), entitiesSql(built.slice(i, i + NAMES_PER_FILE)).join("\n") + "\n");
  }
  return files;
}

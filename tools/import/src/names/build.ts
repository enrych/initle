// Build: the names index from what fetch cached, as a batch directory: SQL files of at most NAMES_PER_FILE names
// (publish applies them in order), every name as one JSON line (the seed is picked from them), and review.md.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { createGunzip, createGzip } from "node:zlib";
import { announceReads, type Database, type PuzzleInD1, readPuzzles } from "../d1";
import { matchKey } from "@initle/core";
import { type OrdinaryWords, readCommonWords, titlesOf, type WordMeaning } from "./common-words";
import { type DeniedSpelling, DENIED_SPELLINGS } from "./denied-spellings";
import { isAliasRedirect } from "./alias-redirects";
import { ALLOWED_CLASSES } from "./classes";
import { CACHE_DIR, enwikiDir, type NamesRun, readRun, WORD_LIST_DIR, wikidataDir } from "./fetch";
import { type IndexedName, indexName, type NameSource, type SpellingRules, type SpellingVerdicts } from "./indexed-name";
import { namesSql } from "./names-sql";
import { readMonthlyViews, yearlyViews } from "./pageviews";
import { type BuildReport, reviewMarkdown } from "./review";
import { type ItemFacts, readFacts } from "./wikidata-facts";
import { readBracketLabels, readKinds, readNameItems, readWikidataAliases } from "./wikidata-classes";
import { type Article, readArticles, readTitleItems, type Redirect } from "./wikipedia-dump";

// About 30 MB of SQL a file: wrangler uploads each to D1's import, which takes up to 5 GB.
const NAMES_PER_FILE = 100_000;
const NAMES_FILE = "names.jsonl.gz";

/** A name with the allowed classes its item is an instance of (indexes in ALLOWED_CLASSES). */
export type BuiltName = IndexedName & { classes: number[] };

export async function buildStep({ out, db }: { out?: string; db: Database }): Promise<void> {
  const run = await readRun();
  announceReads(db);
  const puzzles = await readPuzzles(db);
  const dir = out ?? join(CACHE_DIR, "..", "batches", `names-${run.dumpDate}`);
  const kinds = await readKinds(wikidataDir(run));
  const nameItems = await readNameItems(wikidataDir(run), kinds);
  const commonWords = await readCommonWords(WORD_LIST_DIR);
  console.log(`${nameItems.size} Wikidata items are names; ${commonWords.size} common words; reading the English Wikipedia dump…`);
  const wordItems = await readWordItems(run, commonWords);
  const articles = await readArticles(enwikiDir(run), new Set([...nameItems.keys(), ...wordItems.values()]));
  console.log(`${articles.length} articles; reading page views…`);
  const views = await readViews(run, articles);
  const nameArticles = articles.filter((article) => nameItems.has(article.item));
  const rules = await readRules(run, nameArticles, ordinaryWords(commonWords, wordItems, articles, views.fame, nameItems));
  const { built, report } = buildNames(nameArticles, nameItems, views, rules);
  await writeBatch(dir, built, reviewMarkdown({ ...reportOf(run, nameArticles, built, puzzles), ...report }));
}

/** Every name of a batch, as build wrote it. */
export async function* readBuiltNames(dir: string): AsyncGenerator<BuiltName> {
  for await (const line of createInterface({ input: createReadStream(join(dir, NAMES_FILE)).pipe(createGunzip()), crlfDelay: Infinity })) yield JSON.parse(line) as BuiltName;
}

/** The Wikidata item of each common word's article (by the word's match key), for the words that have one. */
async function readWordItems(run: NamesRun, commonWords: ReadonlyMap<string, string>): Promise<Map<string, number>> {
  const titleItems = await readTitleItems(enwikiDir(run), new Set([...commonWords.values()].flatMap(titlesOf)));
  const wordItems = new Map<string, number>();
  for (const [key, word] of commonWords) {
    const item = titlesOf(word).map((title) => titleItems.get(title)).find((found) => found !== undefined);
    if (item !== undefined) wordItems.set(key, item);
  }
  return wordItems;
}

function ordinaryWords(
  commonWords: ReadonlyMap<string, string>,
  wordItems: ReadonlyMap<string, number>,
  articles: readonly Article[],
  fame: ReadonlyMap<number, number>,
  nameItems: ReadonlyMap<number, unknown>,
): OrdinaryWords {
  const fameOfItem = new Map(articles.map((article) => [article.item, fame.get(article.pageId)!]));
  const meanings = new Map<string, WordMeaning>();
  for (const [key, item] of wordItems) {
    const itemFame = fameOfItem.get(item);
    if (itemFame !== undefined) meanings.set(key, { item, fame: itemFame, isName: nameItems.has(item) });
  }
  return { common: new Set(commonWords.keys()), meanings };
}

/** What decides a name's display and spellings beyond its article. */
type NameRules = { labels: ReadonlyMap<number, string>; wikidataAliases: ReadonlyMap<number, string[]>; facts: ReadonlyMap<number, ItemFacts>; spellings: SpellingRules };

async function readRules(run: NamesRun, nameArticles: readonly Article[], words: OrdinaryWords): Promise<NameRules> {
  return {
    labels: await readBracketLabels(wikidataDir(run)),
    wikidataAliases: await readWikidataAliases(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    facts: await readFacts(wikidataDir(run), new Set(nameArticles.map((article) => article.item))),
    spellings: { words, denied: deniedByName(DENIED_SPELLINGS) },
  };
}

function deniedByName(denied: readonly DeniedSpelling[]): Map<number, Set<string>> {
  const byName = new Map<number, Set<string>>();
  for (const { wikidataId, spelling } of denied) byName.set(wikidataId, new Set([...(byName.get(wikidataId) ?? []), matchKey(spelling)]));
  return byName;
}

/** Each article's fame, its most viewed redirect, and its alias redirects best known first. */
type ArticleViews = { fame: Map<number, number>; mainRedirects: Map<number, string>; aliases: Map<number, string[]> };

/** Each article's views over the year, its redirects' views included (a view of a redirect is a view of it). */
async function readViews(run: NamesRun, articles: readonly Article[]): Promise<ArticleViews> {
  const pagesOf = (article: Article) => [article.pageId, ...article.redirects.map((r) => r.pageId)];
  const viewsOf = await readMonthlyViews(CACHE_DIR, run.months, articles.flatMap(pagesOf));
  const views: ArticleViews = { fame: new Map(), mainRedirects: new Map(), aliases: new Map() };
  for (const article of articles) {
    const monthly = run.months.map(() => 0);
    for (const pageId of pagesOf(article)) viewsOf(pageId).forEach((pageViews, m) => (monthly[m]! += pageViews));
    views.fame.set(article.pageId, yearlyViews(monthly));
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

function buildNames(articles: readonly Article[], nameItems: ReadonlyMap<number, number[]>, views: ArticleViews, rules: NameRules) {
  const built: BuiltName[] = [];
  const report: Pick<BuildReport, "spellingRules" | "wikidataAliases"> = { spellingRules: { ...emptyVerdicts(), namesLeftOut: 0 }, wikidataAliases: [] };
  for (const article of articles) {
    const source: NameSource = {
      wikidataId: article.item,
      title: article.title,
      details: { description: article.description, ...rules.facts.get(article.item)! },
      label: rules.labels.get(article.item) ?? null,
      aliases: views.aliases.get(article.pageId)!,
      mainRedirect: views.mainRedirects.get(article.pageId) ?? null,
      fame: views.fame.get(article.pageId)!,
    };
    const result = indexName({ ...source, aliases: [...source.aliases, ...(rules.wikidataAliases.get(article.item) ?? [])] }, rules.spellings);
    if (!result) continue;
    addVerdicts(report.spellingRules, result.verdicts, result.name);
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

const emptyVerdicts = (): SpellingVerdicts => ({ blocked: [], keptForFame: [], commonAliases: [], shortAliases: [], legalForms: [], denied: [], placeShortNames: [] });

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

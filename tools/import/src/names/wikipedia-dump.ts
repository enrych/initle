// English Wikipedia's articles and their alias redirects, from the database dumps of one date (CC BY-SA; titles and
// categories are facts): page, page_props (each article's Wikidata item), redirect, linktarget and categorylinks.
import { join } from "node:path";
import { REDIRECT_CATEGORIES } from "./alias-redirects";
import { dumpRowLines, firstNumberOf, lastNumberOf, valuesOf } from "./dump-rows";

export const DUMP_TABLES = ["page", "page_props", "redirect", "linktarget", "categorylinks"] as const;

/** An article's short description and free lead image's Commons file name, each null when it has none. */
export type ArticleProps = { description: string | null; image: string | null };

/** An article about one of the items: its page id, title and props, and its redirects with their categories. */
export type Article = { pageId: number; item: number; title: string; props: ArticleProps; redirects: Redirect[] };
type Redirect = { pageId: number; title: string; categories: string[] };

const ARTICLE_NAMESPACE = "0";
const CATEGORY_NAMESPACE = "14";
const WIKIBASE_ITEM = "wikibase_item";
const SHORT_DESCRIPTION = "wikibase-shortdesc";
const FREE_IMAGE = "page_image_free";
const NO_PROPS: ArticleProps = { description: null, image: null };
const IS_REDIRECT = "1";
const DISAMBIGUATION = "disambiguation";

/** The articles about these Wikidata items, with their redirects in the article namespace (not to a section). */
export async function readArticles(dir: string, items: ReadonlySet<number>): Promise<Article[]> {
  const itemsByPage = await readArticleItems(dir, items);
  const props = await readArticleProps(dir, itemsByPage);
  const articles = await readArticleTitles(dir, itemsByPage, props);
  const redirectTargets = await readRedirectTargets(dir, new Map(articles.map((a) => [a.title, a])));
  const redirects = await readRedirectTitles(dir, redirectTargets);
  const categories = await readRedirectCategories(dir, new Set(redirects.keys()));
  for (const [pageId, redirect] of redirects) redirect.article.redirects.push({ pageId, title: redirect.title, categories: categories.get(pageId) ?? [] });
  return articles;
}

/**
 * The Wikidata item of the article each of these titles is, or redirects to (not to a section of one); a title of a
 * disambiguation page, or of no page, has none.
 */
export async function readTitleItems(dir: string, titles: ReadonlySet<string>): Promise<Map<string, number>> {
  const pages = await readPagesTitled(dir, titles);
  const redirectTargets = await readRedirectTargetTitles(dir, new Set([...pages.values()].filter((page) => page.isRedirect).map((page) => page.pageId)));
  const targets = await readPagesTitled(dir, new Set(redirectTargets.values()));
  const articleOf = (page: TitledPage) => (page.isRedirect ? targets.get(redirectTargets.get(page.pageId) ?? "") : page);
  const articles = new Map<string, number>();
  for (const [title, page] of pages) {
    const article = articleOf(page);
    if (article && !article.isRedirect) articles.set(title, article.pageId);
  }
  const items = await readPageItems(dir, new Set(articles.values()));
  const titleItems = new Map<string, number>();
  for (const [title, pageId] of articles) {
    const item = items.get(pageId);
    if (item !== undefined) titleItems.set(title, item);
  }
  return titleItems;
}

export const dumpFile = (dir: string, table: (typeof DUMP_TABLES)[number]) => join(dir, `${table}.sql.gz`);

type TitledPage = { pageId: number; isRedirect: boolean };

/** The article-namespace pages of these titles. */
async function readPagesTitled(dir: string, titles: ReadonlySet<string>): Promise<Map<string, TitledPage>> {
  const pages = new Map<string, TitledPage>();
  for await (const line of dumpRowLines(dumpFile(dir, "page"))) {
    const [pageId, namespace, title, isRedirect] = valuesOf(line, 4);
    if (namespace === ARTICLE_NAMESPACE && titles.has(title!)) pages.set(title!, { pageId: Number(pageId), isRedirect: isRedirect === IS_REDIRECT });
  }
  return pages;
}

/** The title each of these redirects leads to, for redirects to a whole article. */
async function readRedirectTargetTitles(dir: string, redirectIds: ReadonlySet<number>): Promise<Map<number, string>> {
  const targets = new Map<number, string>();
  for await (const line of dumpRowLines(dumpFile(dir, "redirect"))) {
    const [from, namespace, title, interwiki, fragment] = valuesOf(line, 5);
    if (namespace === ARTICLE_NAMESPACE && !interwiki && !fragment && redirectIds.has(Number(from))) targets.set(Number(from), title!);
  }
  return targets;
}

/** The Wikidata item of each of these pages, leaving out disambiguation pages. */
async function readPageItems(dir: string, pageIds: ReadonlySet<number>): Promise<Map<number, number>> {
  const items = new Map<number, number>();
  const disambiguations = new Set<number>();
  for await (const line of dumpRowLines(dumpFile(dir, "page_props"))) {
    const page = firstNumberOf(line);
    if (!pageIds.has(page)) continue;
    const [, name, value] = valuesOf(line, 3);
    if (name === DISAMBIGUATION) disambiguations.add(page);
    if (name === WIKIBASE_ITEM && value?.startsWith("Q")) items.set(page, Number(value.slice(1)));
  }
  for (const page of disambiguations) items.delete(page);
  return items;
}

/** Each page's Wikidata item, for the pages about these items. */
async function readArticleItems(dir: string, items: ReadonlySet<number>): Promise<Map<number, number>> {
  const itemsByPage = new Map<number, number>();
  for await (const line of dumpRowLines(dumpFile(dir, "page_props"))) {
    const [page, name, value] = valuesOf(line, 3);
    if (name !== WIKIBASE_ITEM || !value?.startsWith("Q")) continue;
    const item = Number(value.slice(1));
    if (items.has(item)) itemsByPage.set(Number(page), item);
  }
  return itemsByPage;
}

/** Each page's short description ("Bishop and theologian (354–430)") and free lead image, for these pages. */
async function readArticleProps(dir: string, pages: ReadonlyMap<number, number>): Promise<Map<number, ArticleProps>> {
  const props = new Map<number, ArticleProps>();
  for await (const line of dumpRowLines(dumpFile(dir, "page_props"))) {
    const page = firstNumberOf(line);
    if (!pages.has(page)) continue;
    const [, name, value] = valuesOf(line, 3);
    const text = value?.trim();
    if (!text) continue;
    if (name === SHORT_DESCRIPTION) props.set(page, { ...(props.get(page) ?? NO_PROPS), description: text });
    if (name === FREE_IMAGE) props.set(page, { ...(props.get(page) ?? NO_PROPS), image: text });
  }
  return props;
}

async function readArticleTitles(dir: string, itemsByPage: ReadonlyMap<number, number>, props: ReadonlyMap<number, ArticleProps>): Promise<Article[]> {
  const articles: Article[] = [];
  for await (const line of dumpRowLines(dumpFile(dir, "page"))) {
    const pageId = firstNumberOf(line);
    const item = itemsByPage.get(pageId);
    if (item === undefined) continue;
    const [, namespace, title, isRedirect] = valuesOf(line, 4);
    if (namespace === ARTICLE_NAMESPACE && isRedirect !== IS_REDIRECT) articles.push({ pageId, item, title: title!, props: props.get(pageId) ?? NO_PROPS, redirects: [] });
  }
  return articles;
}

/** Each redirect's article, for the redirects to these articles. */
async function readRedirectTargets(dir: string, articlesByTitle: ReadonlyMap<string, Article>): Promise<Map<number, Article>> {
  const targets = new Map<number, Article>();
  for await (const line of dumpRowLines(dumpFile(dir, "redirect"))) {
    const [from, namespace, title, interwiki, fragment] = valuesOf(line, 5);
    if (namespace !== ARTICLE_NAMESPACE || interwiki || fragment) continue;
    const article = articlesByTitle.get(title!);
    if (article) targets.set(Number(from), article);
  }
  return targets;
}

async function readRedirectTitles(dir: string, targets: ReadonlyMap<number, Article>): Promise<Map<number, { title: string; article: Article }>> {
  const redirects = new Map<number, { title: string; article: Article }>();
  for await (const line of dumpRowLines(dumpFile(dir, "page"))) {
    const pageId = firstNumberOf(line);
    const article = targets.get(pageId);
    if (!article) continue;
    const [, namespace, title] = valuesOf(line, 3);
    if (namespace === ARTICLE_NAMESPACE) redirects.set(pageId, { title: title!, article });
  }
  return redirects;
}

/** The categories that decide whether a redirect is an alias, for these redirects. */
async function readRedirectCategories(dir: string, redirectIds: ReadonlySet<number>): Promise<Map<number, string[]>> {
  const categoryNames = new Map<number, string>();
  for await (const line of dumpRowLines(dumpFile(dir, "linktarget"))) {
    const [id, namespace, title] = valuesOf(line, 3);
    const name = title!.replace(/_/g, " ");
    if (namespace === CATEGORY_NAMESPACE && REDIRECT_CATEGORIES.has(name)) categoryNames.set(Number(id), name);
  }
  const categories = new Map<number, string[]>();
  for await (const line of dumpRowLines(dumpFile(dir, "categorylinks"))) {
    const from = firstNumberOf(line);
    if (!redirectIds.has(from)) continue;
    const name = categoryNames.get(lastNumberOf(line));
    if (name) categories.set(from, [...(categories.get(from) ?? []), name]);
  }
  return categories;
}

// English Wikipedia's articles and their alias redirects, from the database dumps of one date (CC BY-SA; titles and
// categories are facts): page, page_props (each article's Wikidata item), redirect, linktarget and categorylinks.
import { join } from "node:path";
import { REDIRECT_CATEGORIES } from "./alias-redirects";
import { dumpRowLines, firstNumberOf, lastNumberOf, valuesOf } from "./dump-rows";

export const DUMP_TABLES = ["page", "page_props", "redirect", "linktarget", "categorylinks"] as const;

/**
 * An article about one of the items: its page id, title and short description (null when it has none), and its
 * redirects with their categories.
 */
export type Article = { pageId: number; item: number; title: string; description: string | null; redirects: Redirect[] };
export type Redirect = { pageId: number; title: string; categories: string[] };

const ARTICLE_NAMESPACE = "0";
const CATEGORY_NAMESPACE = "14";
const WIKIBASE_ITEM = "wikibase_item";
const SHORT_DESCRIPTION = "wikibase-shortdesc";
const IS_REDIRECT = "1";
const DISAMBIGUATION = "disambiguation";

/** The articles about these Wikidata items, with their redirects in the article namespace (not to a section). */
export async function readArticles(dir: string, items: ReadonlySet<number>): Promise<Article[]> {
  const itemsByPage = await readArticleItems(dir, items);
  const descriptions = await readShortDescriptions(dir, itemsByPage);
  const articles = await readArticleTitles(dir, itemsByPage, descriptions);
  const redirectTargets = await readRedirectTargets(dir, new Map(articles.map((a) => [a.title, a])));
  const redirects = await readRedirectTitles(dir, redirectTargets);
  const categories = await readRedirectCategories(dir, new Set(redirects.keys()));
  for (const [pageId, redirect] of redirects) redirect.article.redirects.push({ pageId, title: redirect.title, categories: categories.get(pageId) ?? [] });
  return articles;
}

/** The pages a title reaches: its own page (an article, a disambiguation page or a redirect), then a redirect's target. */
export type TitlePages = { pageIds: number[]; item: number | null };

/**
 * The pages of each of these titles that has one, with the Wikidata item of the article among them (a redirect's
 * target, not a section of one); a disambiguation page has no item.
 */
export async function readTitlePages(dir: string, titles: ReadonlySet<string>): Promise<Map<string, TitlePages>> {
  const pages = await readPagesTitled(dir, titles);
  const redirectTargets = await readRedirectTargetTitles(dir, new Set([...pages.values()].filter((page) => page.isRedirect).map((page) => page.pageId)));
  const targets = await readPagesTitled(dir, new Set(redirectTargets.values()));
  const pageIdsOf = new Map<string, number[]>();
  for (const [title, page] of pages) {
    const target = page.isRedirect ? targets.get(redirectTargets.get(page.pageId) ?? "") : undefined;
    pageIdsOf.set(title, target ? [page.pageId, target.pageId] : [page.pageId]);
  }
  const items = await readPageItems(dir, new Set([...pageIdsOf.values()].flat()));
  const titlePages = new Map<string, TitlePages>();
  for (const [title, pageIds] of pageIdsOf) titlePages.set(title, { pageIds, item: pageIds.map((pageId) => items.get(pageId)).find((item) => item !== undefined) ?? null });
  return titlePages;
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

/** Each page's short description ("Bishop and theologian (354–430)"), for these pages. */
async function readShortDescriptions(dir: string, pages: ReadonlyMap<number, number>): Promise<Map<number, string>> {
  const descriptions = new Map<number, string>();
  for await (const line of dumpRowLines(dumpFile(dir, "page_props"))) {
    const page = firstNumberOf(line);
    if (!pages.has(page)) continue;
    const [, name, value] = valuesOf(line, 3);
    if (name === SHORT_DESCRIPTION && value?.trim()) descriptions.set(page, value.trim());
  }
  return descriptions;
}

async function readArticleTitles(dir: string, itemsByPage: ReadonlyMap<number, number>, descriptions: ReadonlyMap<number, string>): Promise<Article[]> {
  const articles: Article[] = [];
  for await (const line of dumpRowLines(dumpFile(dir, "page"))) {
    const pageId = firstNumberOf(line);
    const item = itemsByPage.get(pageId);
    if (item === undefined) continue;
    const [, namespace, title, isRedirect] = valuesOf(line, 4);
    if (namespace === ARTICLE_NAMESPACE && isRedirect !== IS_REDIRECT) articles.push({ pageId, item, title: title!, description: descriptions.get(pageId) ?? null, redirects: [] });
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

// English Wikipedia's articles and their alias redirects, from the database dumps of one date (CC BY-SA; titles and
// categories are facts): page, page_props (each article's Wikidata item), redirect, linktarget and categorylinks.
import { join } from "node:path";
import { REDIRECT_CATEGORIES } from "./alias-redirects";
import { dumpRowLines, firstNumberOf, lastNumberOf, valuesOf } from "./dump-rows";

export const DUMP_TABLES = ["page", "page_props", "redirect", "linktarget", "categorylinks"] as const;

/** An article about one of the items: its page id and title, and its redirects with their categories. */
export type Article = { pageId: number; item: number; title: string; redirects: Redirect[] };
export type Redirect = { pageId: number; title: string; categories: string[] };

const ARTICLE_NAMESPACE = "0";
const CATEGORY_NAMESPACE = "14";
const WIKIBASE_ITEM = "wikibase_item";
const IS_REDIRECT = "1";

/** The articles about these Wikidata items, with their redirects in the article namespace (not to a section). */
export async function readArticles(dir: string, items: ReadonlySet<number>): Promise<Article[]> {
  const itemsByPage = await readArticleItems(dir, items);
  const articles = await readArticleTitles(dir, itemsByPage);
  const redirectTargets = await readRedirectTargets(dir, new Map(articles.map((a) => [a.title, a])));
  const redirects = await readRedirectTitles(dir, redirectTargets);
  const categories = await readRedirectCategories(dir, new Set(redirects.keys()));
  for (const [pageId, redirect] of redirects) redirect.article.redirects.push({ pageId, title: redirect.title, categories: categories.get(pageId) ?? [] });
  return articles;
}

export const dumpFile = (dir: string, table: (typeof DUMP_TABLES)[number]) => join(dir, `${table}.sql.gz`);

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

async function readArticleTitles(dir: string, itemsByPage: ReadonlyMap<number, number>): Promise<Article[]> {
  const articles: Article[] = [];
  for await (const line of dumpRowLines(dumpFile(dir, "page"))) {
    const pageId = firstNumberOf(line);
    const item = itemsByPage.get(pageId);
    if (item === undefined) continue;
    const [, namespace, title, isRedirect] = valuesOf(line, 4);
    if (namespace === ARTICLE_NAMESPACE && isRedirect !== IS_REDIRECT) articles.push({ pageId, item, title: title!, redirects: [] });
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

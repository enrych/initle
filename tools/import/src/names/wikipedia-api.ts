// English Wikipedia's APIs (the titles, categories and page views used here are facts): redirects and their
// categories from the Action API, page views from the Wikimedia REST API. Only for small sets (the dev seed): the full
// import reads the dumps. Polite: the project's User-Agent, one request at a time, a pause between, retries backing off.
import { chunk } from "@initle/core";
import { pause } from "../pause";
import { USER_AGENT } from "./user-agent";

const ACTION_API = "https://en.wikipedia.org/w/api.php";
const PAGEVIEWS_API = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user";
const PAUSE_MS = 100;
const TITLES_PER_REQUEST = 50;
const TIMEOUT_MS = 60_000;
const ATTEMPTS = 5;
const RETRY_PAUSE_MS = 5_000;
const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];
const NOT_FOUND = 404;

type Page = { title: string; redirects?: { title: string }[]; categories?: { title: string }[] };
type QueryAnswer = { query?: { pages: Page[] }; continue?: Record<string, string> };

/** Each title's redirects in the article namespace, not those to a section of it. */
export async function redirectsOf(titles: readonly string[]): Promise<Map<string, string[]>> {
  const redirects = new Map<string, string[]>(titles.map((title) => [title, []]));
  const params = { prop: "redirects", rdnamespace: "0", rdshow: "!fragment", rdlimit: "max" };
  for (const page of await queryPages(titles, params)) redirects.get(page.title)?.push(...(page.redirects ?? []).map((r) => r.title));
  return redirects;
}

/** Each page's categories, without the "Category:" prefix ("Redirects from alternative names"). */
export async function categoriesOf(titles: readonly string[]): Promise<Map<string, string[]>> {
  const categories = new Map<string, string[]>(titles.map((title) => [title, []]));
  for (const page of await queryPages(titles, { prop: "categories", cllimit: "max" }))
    categories.get(page.title)?.push(...(page.categories ?? []).map((c) => c.title.replace(/^Category:/, "")));
  return categories;
}

/** A title's views by people (not bots) over the months from `from` to `to` (YYYYMMDD), 0 when it has none. */
export async function viewsOf(title: string, from: string, to: string): Promise<number> {
  const response = await get(`${PAGEVIEWS_API}/${encodeURIComponent(title.replace(/ /g, "_"))}/monthly/${from}00/${to}00`);
  if (response.status === NOT_FOUND) return 0;
  const answer = (await response.json()) as { items: { views: number }[] };
  return answer.items.reduce((sum, item) => sum + item.views, 0);
}

/** The pages an Action API query answers for these titles, every continuation followed. */
async function queryPages(titles: readonly string[], params: Record<string, string>): Promise<Page[]> {
  const pages: Page[] = [];
  for (const part of chunk(titles, TITLES_PER_REQUEST)) {
    let next: Record<string, string> = {};
    do {
      const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", titles: part.join("|"), ...params, ...next });
      const answer = (await (await get(`${ACTION_API}?${query}`)).json()) as QueryAnswer;
      pages.push(...(answer.query?.pages ?? []));
      next = answer.continue ?? {};
    } while (Object.keys(next).length);
  }
  return pages;
}

/** A GET answered OK or 404, retried while a failure may pass. */
async function get(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    await pause(PAUSE_MS);
    const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
    if (response && (response.ok || response.status === NOT_FOUND)) return response;
    if ((response && !RETRYABLE_STATUSES.includes(response.status)) || attempt >= ATTEMPTS) throw new Error(`${url}: ${response ? `${response.status} ${response.statusText}` : "no answer"}`);
    await pause(RETRY_PAUSE_MS * attempt);
  }
}

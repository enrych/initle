// English Wikipedia's APIs (CC BY-SA text; the titles and page views used here are facts): redirects from the Action
// API, page views from the Wikimedia REST API. Only for small sets (the dev seed): the full import reads the dumps.
// Polite: the project's User-Agent, one request at a time, a pause between.
import { pause } from "../pause";
import { USER_AGENT } from "./user-agent";

const ACTION_API = "https://en.wikipedia.org/w/api.php";
const PAGEVIEWS_API = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user";
const PAUSE_MS = 100;
const TITLES_PER_REQUEST = 50;

/** Each title's redirects in the article namespace, not those to a section of it. */
export async function redirectsOf(titles: readonly string[]): Promise<Map<string, string[]>> {
  const redirects = new Map<string, string[]>(titles.map((title) => [title, []]));
  for (let i = 0; i < titles.length; i += TITLES_PER_REQUEST) {
    let next: Record<string, string> = {};
    do {
      const params = { action: "query", format: "json", formatversion: "2", prop: "redirects", rdnamespace: "0", rdshow: "!fragment", rdlimit: "max", titles: titles.slice(i, i + TITLES_PER_REQUEST).join("|"), ...next };
      const answer = (await getJson(`${ACTION_API}?${new URLSearchParams(params)}`)) as RedirectsAnswer;
      for (const page of answer.query.pages) redirects.get(page.title)?.push(...(page.redirects ?? []).map((r) => r.title));
      next = answer.continue ?? {};
    } while (Object.keys(next).length);
  }
  return redirects;
}

type RedirectsAnswer = { query: { pages: { title: string; redirects?: { title: string }[] }[] }; continue?: Record<string, string> };

/** A title's views by people (not bots) over the months from `from` to `to` (YYYYMMDD), 0 when it has none. */
export async function viewsOf(title: string, from: string, to: string): Promise<number> {
  const answer = (await getJson(`${PAGEVIEWS_API}/${encodeURIComponent(title.replace(/ /g, "_"))}/monthly/${from}00/${to}00`)) as { items?: { views: number }[] } | null;
  return (answer?.items ?? []).reduce((sum, item) => sum + item.views, 0);
}

/** The JSON answer, or null for a 404 (no views recorded). */
async function getJson(url: string): Promise<unknown> {
  await pause(PAUSE_MS);
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(60_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  return response.json();
}

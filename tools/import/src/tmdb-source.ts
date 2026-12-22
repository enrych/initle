// The tmdb source adapter: a pack's films from TMDB. Discover lists them by original language and country of origin,
// one release year at a time (one month at a time for a year past discover's 500 pages); then each film's details,
// credits and external ids. Its popularity is the film's vote count. Every answer is cached (tmdb.ts).
import { registerAdapter, type LoadOptions } from "./adapters";
import { tmdbSourceOf, type Pack, type TmdbSource } from "./packs";
import { isRomanised } from "./puzzle";
import { isSource, sourceOf } from "./source";
import { createTmdbClient, tmdbToken, type TmdbGet } from "./tmdb";
import { isImdbId, type LoadedTitles, type Title } from "./title";

/** The first year with a Hindi film (Raja Harishchandra, 1913) is after this. */
const FIRST_YEAR = 1900;
/** Discover answers at most this many pages of a query. */
const MAX_PAGES = 500;
/** Details fetched at once: the client keeps them under the rate limit. */
const DETAILS_AT_ONCE = 8;
/** Lead actors a hint may name, in billing order. */
const LEADS = 3;
const PROGRESS_EVERY = 500;

registerAdapter({ key: "tmdb", measure: "votes", floor: 0, load: loadTitles });

/** A film as TMDB's details give it (the fields used). */
export type TmdbFilm = {
  id: number;
  title: string;
  original_title: string;
  release_date: string;
  vote_count: number;
  imdb_id: string | null;
  external_ids: { wikidata_id: string | null };
  credits: { cast: { name: string; order: number }[]; crew: { name: string; job: string }[] };
};

type DiscoverPage = { results: { id: number }[]; total_pages: number };
/** A release-date range for discover: whole days, both ends included. */
type DateRange = { from: string; to: string };

/** Every film of the pack: its titles, and the films left out because no id can key them. */
async function loadTitles(pack: Pack, { refresh = false }: LoadOptions): Promise<LoadedTitles> {
  const source = tmdbSourceOf(pack);
  const client = createTmdbClient({ token: tmdbToken(), refresh });
  const ids = await discoverFilms(pack.id, source, client.get, new Date().getUTCFullYear());
  const films = await fetchFilms(pack.id, ids, client.get);
  const titles = films.flatMap((film) => titleOf(film) ?? []);
  console.error(`  ${pack.id}: ${films.length - titles.length} films have neither a Wikidata item nor an IMDb id; left out`);
  return { fetchedAt: client.oldestAnswer() ?? new Date().toISOString(), titles };
}

/** The ids of every film discover lists for the source, release year by release year. */
export async function discoverFilms(packId: string, source: TmdbSource, get: TmdbGet, lastYear: number): Promise<number[]> {
  const ids = new Set<number>();
  for (let year = FIRST_YEAR; year <= lastYear; year++) {
    for (const id of await discoverYear(source, get, year)) ids.add(id);
    if (year % 10 === 0) console.error(`  ${packId}: ${ids.size} films to ${year}`);
  }
  return [...ids];
}

/** A year's films; a year past discover's page limit, month by month. */
async function discoverYear(source: TmdbSource, get: TmdbGet, year: number): Promise<number[]> {
  const whole = { from: `${year}-01-01`, to: `${year}-12-31` };
  const first = await discoverPage(source, get, whole, 1);
  if (first.total_pages <= MAX_PAGES) return discoverRange(source, get, whole, first);
  const ids: number[] = [];
  for (const range of monthsOf(year)) ids.push(...(await discoverRange(source, get, range, await discoverPage(source, get, range, 1))));
  return ids;
}

async function discoverRange(source: TmdbSource, get: TmdbGet, range: DateRange, first: DiscoverPage): Promise<number[]> {
  if (first.total_pages > MAX_PAGES) throw new Error(`TMDB discover ${range.from}..${range.to}: ${first.total_pages} pages, past its ${MAX_PAGES}.`);
  const ids = first.results.map((film) => film.id);
  for (let page = 2; page <= first.total_pages; page++) ids.push(...(await discoverPage(source, get, range, page)).results.map((film) => film.id));
  return ids;
}

async function discoverPage(source: TmdbSource, get: TmdbGet, range: DateRange, page: number): Promise<DiscoverPage> {
  return (await get("/discover/movie", {
    with_original_language: source.originalLanguage,
    with_origin_country: source.originCountry,
    "primary_release_date.gte": range.from,
    "primary_release_date.lte": range.to,
    include_adult: "false",
    include_video: "false",
    sort_by: "primary_release_date.asc",
    page: String(page),
  })) as DiscoverPage;
}

function monthsOf(year: number): DateRange[] {
  return Array.from({ length: 12 }, (_, n) => {
    const month = String(n + 1).padStart(2, "0");
    const lastDay = new Date(Date.UTC(year, n + 1, 0)).getUTCDate();
    return { from: `${year}-${month}-01`, to: `${year}-${month}-${lastDay}` };
  });
}

/** Each film's details, credits and external ids, a few at a time. */
async function fetchFilms(packId: string, ids: readonly number[], get: TmdbGet): Promise<TmdbFilm[]> {
  const films: TmdbFilm[] = [];
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]!;
      films.push((await get(`/movie/${id}`, { append_to_response: "credits,external_ids", language: "en-US" })) as TmdbFilm);
      if (films.length % PROGRESS_EVERY === 0) console.error(`  ${packId}: details ${films.length}/${ids.length}`);
    }
  };
  await Promise.all(Array.from({ length: DETAILS_AT_ONCE }, worker));
  return films.sort((a, b) => a.id - b.id);
}

/** The film as a title, or null when neither a Wikidata item nor an IMDb id can key it. */
export function titleOf(film: TmdbFilm): Title | null {
  const wikidata = film.external_ids.wikidata_id;
  const source = wikidata && isSource(sourceOf(wikidata)) ? sourceOf(wikidata) : null;
  const imdbId = film.imdb_id && isImdbId(film.imdb_id) ? film.imdb_id : null;
  if (!source && !imdbId) return null;
  const year = Number(film.release_date.slice(0, 4));
  return {
    source,
    imdbId,
    label: labelOf(film),
    popularity: film.vote_count,
    description: null,
    year: year || null,
    creators: unique(film.credits.crew.filter((member) => member.job === "Director").map((member) => member.name)),
    fallback: unique([...film.credits.cast].sort((a, b) => a.order - b.order).map((member) => member.name)).slice(0, LEADS),
    types: [],
  };
}

/**
 * The title players know: the original when it's romanised ("Kabhi Khushi Kabhie Gham..."), as TMDB's English title
 * is often a translation of it ("Sometimes Happy, Sometimes Sad"); else the English title (the original is in Devanagari).
 */
function labelOf(film: TmdbFilm): string {
  return film.original_title.trim() && isRomanised(film.original_title) ? film.original_title : film.title;
}

const unique = (names: readonly string[]) => [...new Set(names)];

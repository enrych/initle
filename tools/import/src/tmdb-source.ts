// The tmdb source adapter: a pack's films from TMDB. Discover lists them by original language and country of origin,
// one release year at a time (one month at a time for a year past discover's 500 pages); then each film's details,
// credits and external ids, and for a film whose original title isn't in Latin letters its alternative titles (to find
// the romanised one). Its popularity is the film's vote count. Every answer is cached (tmdb.ts).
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
/** Where a romanised alternative title is looked for, best first: the film's own country, then English-speaking ones. */
const ROMANISED_TITLE_COUNTRIES = ["IN", "GB", "US"];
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
  /** Fetched only for a film whose original title isn't romanised. */
  alternative_titles?: { titles: AlternativeTitle[] };
};

/** `type` says what kind of title it is, e.g. "informal short title", "Devanagari"; empty for the title itself. */
type AlternativeTitle = { iso_3166_1: string; title: string; type: string };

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
      const film = (await get(`/movie/${id}`, { append_to_response: "credits,external_ids", language: "en-US" })) as TmdbFilm;
      if (!isRomanised(film.original_title)) film.alternative_titles = (await get(`/movie/${id}/alternative_titles`)) as { titles: AlternativeTitle[] };
      films.push(film);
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
 * The title players know, romanised: the original when it's in Latin letters. Else the romanised title that sounds most
 * like the original, from the English title and the alternative titles of India, Britain and the US: TMDB's English
 * title is a transliteration ("Bajrangi Bhaijaan") or a translation ("Lost Ladies" for "Laapataa Ladies"), and so is
 * each alternative title ("Brother Bajrangi"). A tie keeps the English title.
 */
function labelOf(film: TmdbFilm): string {
  if (film.original_title.trim() && isRomanised(film.original_title)) return film.original_title;
  const original = soundOf(transliterate(film.original_title));
  let best = { title: film.title, score: likeness(original, soundOf(film.title)) };
  for (const title of romanisedAlternatives(film)) {
    const score = likeness(original, soundOf(title));
    if (score > best.score) best = { title, score };
  }
  return best.title;
}

function romanisedAlternatives(film: TmdbFilm): string[] {
  const titles = film.alternative_titles?.titles ?? [];
  return ROMANISED_TITLE_COUNTRIES.flatMap((country) => titles.filter((alt) => alt.iso_3166_1 === country && !alt.type && isPlainLatin(alt.title)).map((alt) => alt.title));
}

/** Plain Latin letters only: a scholarly transliteration ("Strī 2: Sarakaṭē kā ātaṅka") isn't how players write it. */
const isPlainLatin = (title: string) => /^[\x20-\x7E‘’]+$/.test(title);

/** Devanagari consonants (and nasal signs) in Latin letters. A nukta letter is its base and the nukta (dropped) in NFC. */
const DEVANAGARI: Record<string, string> = {
  क: "k", ख: "k", ग: "g", घ: "g", ङ: "n", च: "c", छ: "c", ज: "j", झ: "j", ञ: "n", ट: "t", ठ: "t", ड: "d", ढ: "d", ण: "n",
  त: "t", थ: "t", द: "d", ध: "d", न: "n", प: "p", फ: "p", ब: "b", भ: "b", म: "m", य: "y", र: "r", ल: "l", व: "v", श: "s",
  ष: "s", स: "s", ह: "h", "\u0902": "n", "\u0901": "n",
};

/** A rough romanisation: consonants and nasal signs as Latin letters, Latin letters and digits kept, the rest dropped. */
function transliterate(text: string): string {
  return [...text.normalize("NFC")].map((char) => DEVANAGARI[char] ?? (/[a-z0-9 ]/i.test(char) ? char : "")).join("");
}

/** A title's consonant skeleton, the way it sounds: "Laapataa Ladies" → "lptlds". */
function soundOf(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]/g, "")
    .replaceAll("ch", "c")
    .replaceAll("sh", "s")
    .replace(/[aeiouh]/g, "")
    .replace(/[qx]/g, "k")
    .replace(/z/g, "j")
    .replace(/f/g, "p")
    .replace(/w/g, "v");
}

/** How alike two skeletons are, 0 to 1: their longest common subsequence over the longer. */
function likeness(a: string, b: string): number {
  if (!a || !b) return 0;
  let row = new Array<number>(b.length + 1).fill(0);
  for (const charA of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next[j] = charA === b[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!);
    row = next;
  }
  return row[b.length]! / Math.max(a.length, b.length);
}

const unique = (names: readonly string[]) => [...new Set(names)];

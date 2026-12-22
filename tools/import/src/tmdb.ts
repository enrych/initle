// The TMDB API (v3), used under its terms (https://www.themoviedb.org/api-terms-of-use): the token comes from the
// environment (TMDB_TOKEN), requests stay under TMDB's rate limit with a 429's Retry-After honoured, and each answer
// is cached in tools/import/.cache/tmdb (gitignored) for at most six months, the longest the terms allow.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pause } from "./pause";

const API = "https://api.themoviedb.org/3";
export const TMDB_CACHE_DIR = join(import.meta.dirname, "..", ".cache", "tmdb");
/** Six months: the terms' limit on keeping TMDB content cached. */
export const CACHE_MAX_AGE_MS = 182 * 24 * 60 * 60 * 1000;
/** At most this many requests a second: TMDB's limit is about 40; the import stays well under it. */
const REQUESTS_PER_SECOND = 18;
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 6;
const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];
const RETRY_PAUSE_MS = 2_000;

/** A GET of an API path ("/movie/42") with its query parameters: the JSON answer. */
export type TmdbGet = (path: string, params?: Record<string, string>) => Promise<unknown>;

/** A run's GET, and when the oldest answer it gave was fetched (null before any). */
export type TmdbClient = { get: TmdbGet; oldestAnswer: () => string | null };

type CachedAnswer = { fetchedAt: string; request: string; body: unknown };
/** `refresh`: fetch again, ignoring the cache. */
type TmdbClientOptions = { token: string; refresh?: boolean; cacheDir?: string; now?: () => number };

/** The token from TMDB_TOKEN; an import from TMDB can't run without one. */
export function tmdbToken(): string {
  const token = process.env.TMDB_TOKEN;
  if (!token) throw new Error("Set TMDB_TOKEN (a TMDB API read access token) to fetch from TMDB.");
  return token;
}

/** A client for one run: answers from the cache while fresh, else from TMDB at a polite rate. */
export function createTmdbClient({ token, refresh = false, cacheDir = TMDB_CACHE_DIR, now = Date.now }: TmdbClientOptions): TmdbClient {
  const nextSlot = rateGate(now);
  let oldest: string | null = null;
  const answered = (answer: CachedAnswer) => {
    if (!oldest || answer.fetchedAt < oldest) oldest = answer.fetchedAt;
    return answer.body;
  };
  const get: TmdbGet = async (path, params = {}) => {
    const request = requestOf(path, params);
    const cached = refresh ? null : await readCached(cacheDir, request, now());
    if (cached) return answered(cached);
    const answer = { fetchedAt: new Date(now()).toISOString(), request, body: await requestWithRetries(request, token, nextSlot) };
    await writeCached(cacheDir, answer);
    return answered(answer);
  };
  return { get, oldestAnswer: () => oldest };
}

/** The path and its parameters, sorted: the cache key, and the URL without the API's base. */
export function requestOf(path: string, params: Record<string, string>): string {
  const query = new URLSearchParams(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))).toString();
  return query ? `${path}?${query}` : path;
}

/** Waits for this request's turn: turns are 1/REQUESTS_PER_SECOND apart, however many requests run at once. */
function rateGate(now: () => number): () => Promise<void> {
  const interval = 1000 / REQUESTS_PER_SECOND;
  let next = 0;
  return async () => {
    const slot = Math.max(now(), next);
    next = slot + interval;
    await pause(slot - now());
  };
}

async function requestWithRetries(request: string, token: string, nextSlot: () => Promise<void>): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    await nextSlot();
    const result = await requestOnce(request, token);
    if (result.ok) return result.body;
    if (!result.retryable || attempt >= ATTEMPTS) throw new Error(`TMDB ${request} failed (${result.status}).`);
    const wait = Math.max(result.retryAfterMs, RETRY_PAUSE_MS * attempt);
    console.error(`  TMDB: ${result.status}; retrying in ${Math.round(wait / 1000)} s`);
    await pause(wait);
  }
}

type Answer = { ok: true; body: unknown } | { ok: false; status: string; retryable: boolean; retryAfterMs: number };

async function requestOnce(request: string, token: string): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(`${API}${request}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, status: (e as Error).message, retryable: true, retryAfterMs: 0 };
  }
  if (response.ok) return { ok: true, body: await response.json() };
  const retryAfter = Number(response.headers.get("retry-after") ?? NaN);
  return {
    ok: false,
    status: `${response.status} ${response.statusText}`,
    retryable: RETRYABLE_STATUSES.includes(response.status),
    retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : 0,
  };
}

const cacheFile = (cacheDir: string, request: string) => join(cacheDir, `${createHash("sha256").update(request).digest("hex")}.json`);

/** The cached answer, if there is one younger than six months. */
async function readCached(cacheDir: string, request: string, now: number): Promise<CachedAnswer | null> {
  let cached: CachedAnswer;
  try {
    cached = JSON.parse(await readFile(cacheFile(cacheDir, request), "utf8")) as CachedAnswer;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`TMDB cache for ${request} can't be read (${(e as Error).message}); fetching again.`);
    return null;
  }
  return now - Date.parse(cached.fetchedAt) < CACHE_MAX_AGE_MS ? cached : null;
}

async function writeCached(cacheDir: string, answer: CachedAnswer): Promise<void> {
  await mkdir(cacheDir, { recursive: true });
  await writeFile(cacheFile(cacheDir, answer.request), JSON.stringify(answer));
}

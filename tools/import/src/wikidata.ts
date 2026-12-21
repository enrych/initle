// The Wikidata Query Service (CC0 data), used politely: a descriptive User-Agent with the project's public contact,
// one request at a time with a pause between, and Retry-After honoured.
import { pause } from "./pause";

const USER_AGENT = "Initle importer (https://github.com/enrych/initle)";
const ENDPOINT = "https://query.wikidata.org/sparql";
const PAUSE_MS = 2_000;
const TIMEOUT_MS = 120_000;
// A page of every film can meet three 502s in a row on a busy service (seen December 2026) and pass on the next try.
const ATTEMPTS = 6;
const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];
const RETRY_PAUSE_MS = 10_000;
const CUT_SHORT = "answer cut short (60 s limit?)";

/** One result row: variable name → value. */
export type Row = Record<string, { value: string } | undefined>;
export type Query = (sparql: string) => Promise<Row[]>;

type Failure = { status: string; retryable: boolean; retryAfterMs: number };

/** A query function for one run: its queries go one at a time, PAUSE_MS apart, each retried while it may pass. */
export function createWikidataClient(): Query {
  let lastRequestAt = 0;
  return async (sparql) => {
    for (let attempt = 1; ; attempt++) {
      await pause(Math.max(0, lastRequestAt + PAUSE_MS - Date.now()));
      lastRequestAt = Date.now();
      const result = await requestOnce(sparql);
      if (Array.isArray(result)) return result;
      if (!result.retryable || attempt >= ATTEMPTS) throw new Error(`Wikidata query failed (${result.status}).${advice(result)}`);
      const wait = Math.max(result.retryAfterMs, RETRY_PAUSE_MS * attempt);
      console.error(`  Wikidata: ${result.status}; retrying in ${Math.round(wait / 1000)} s`);
      await pause(wait);
    }
  };
}

async function requestOnce(sparql: string): Promise<Row[] | Failure> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "User-Agent": USER_AGENT, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query: sparql }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { status: (e as Error).message, retryable: true, retryAfterMs: 0 };
  }
  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after") ?? NaN);
    return {
      status: `${response.status} ${response.statusText}`,
      retryable: RETRYABLE_STATUSES.includes(response.status),
      retryAfterMs: Number.isFinite(retryAfter) ? retryAfter * 1000 : 0,
    };
  }
  const text = await response.text();
  try {
    return (JSON.parse(text) as { results: { bindings: Row[] } }).results.bindings;
  } catch {
    // A query that outruns the service's 60 s limit (which depends on load) can end mid-stream with a 200.
    return { status: CUT_SHORT, retryable: true, retryAfterMs: 0 };
  }
}

const advice = (failure: Failure) => (failure.status === CUT_SHORT ? " Raise the floor or narrow the query." : "");

/** "http://www.wikidata.org/entity/Q42" → "Q42". */
export const qidOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

export const itemNumberOf = (qid: string) => Number(qid.slice(1));

/**
 * SPARQL binding `variable` to `node`'s English name: its English label, else its "mul" label (Wikidata's label
 * for all languages, which replaces the English one when they're the same, e.g. most people's names).
 */
export function englishName(node: string, variable: string): string {
  const v = variable.slice(1);
  return `OPTIONAL { ${node} rdfs:label ?${v}En. FILTER(LANG(?${v}En) = "en") }
  OPTIONAL { ${node} rdfs:label ?${v}Mul. FILTER(LANG(?${v}Mul) = "mul") }
  BIND(COALESCE(?${v}En, ?${v}Mul) AS ${variable})`;
}

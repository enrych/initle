// Wikidata (CC0) through QLever (https://qlever.dev, University of Freiburg): the same SPARQL as the Wikidata Query
// Service, but it answers queries over millions of items in seconds instead of timing out at 60 s. Used politely: a
// descriptive User-Agent, one query at a time, and its query-time budget (600 s an hour per client) waited out.
import { pause } from "../pause";
import { USER_AGENT } from "./user-agent";

const ENDPOINT = "https://qlever.dev/api/wikidata";
const TIMEOUT_MS = 30 * 60_000;
const TOO_MANY_REQUESTS = 429;
const ATTEMPTS = 10;
const DEFAULT_RETRY_S = 60;

export const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>`;

/** The answer's rows as tab-separated values, the header row first. */
export async function queryTsv(sparql: string): Promise<string[][]> {
  let response = await post(sparql);
  for (let attempt = 1; response.status === TOO_MANY_REQUESTS && attempt < ATTEMPTS; attempt++) {
    const waitS = retryAfterS(await response.text());
    console.error(`  QLever: over its query-time budget; retrying in ${waitS} s`);
    await pause(waitS * 1000);
    response = await post(sparql);
  }
  if (!response.ok) throw new Error(`QLever query failed (${response.status} ${response.statusText}): ${(await response.text()).slice(0, 500)}`);
  return (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

const post = (sparql: string) =>
  fetch(ENDPOINT, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, Accept: "text/tab-separated-values", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ query: `${PREFIXES}\n${sparql}` }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

/** The wait QLever's refusal names ("Please retry in 17s"), plus a second. */
function retryAfterS(refusal: string): number {
  const seconds = /retry in (\d+)s/.exec(refusal)?.[1];
  return (seconds ? Number(seconds) : DEFAULT_RETRY_S) + 1;
}

/** "<http://www.wikidata.org/entity/Q42>" → 42. */
export const itemNumberOfIri = (iri: string) => Number(iri.slice(iri.lastIndexOf("/Q") + 2, -1));

/** A TSV literal ("Douglas Adams"@en, with \" and \\ escaped) → its text. */
export const textOfLiteral = (literal: string) => literal.slice(1, literal.lastIndexOf('"')).replace(/\\(.)/g, "$1");

// Wikidata (CC0) through QLever (https://qlever.dev, University of Freiburg): the same SPARQL as the Wikidata Query
// Service, but it answers queries over millions of items in seconds instead of timing out at 60 s. Used politely: a
// descriptive User-Agent, one query at a time, and its query-time budget (600 s an hour per client) waited out.
// Answers come from its export action: millions of rows in seconds, where the same query sent as an ordinary SPARQL
// request streams at a few thousand rows a second and runs out of budget.
import { createReadStream, createWriteStream } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { pause } from "../pause";
import { USER_AGENT } from "./user-agent";

const ENDPOINT = "https://qlever.dev/api/wikidata";
const TIMEOUT_MS = 30 * 60_000;
const TOO_MANY_REQUESTS = 429;
const ATTEMPTS = 10;
const DEFAULT_RETRY_S = 60;
const BUDGET_REFILL_WAIT_S = 300;
const RAN_OUT_OF_BUDGET = "Operation timed out";
const NEWLINE = 0x0a;

const PREFIXES = `PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>`;

/** The answer's rows as tab-separated values, the header row first. */
async function queryTsv(sparql: string): Promise<string[][]> {
  const response = await exportAnswer(sparql);
  return (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
}

/**
 * The answer to `SELECT <select> WHERE { <where> }`, as tab-separated values with a header row, written to a file: for
 * answers of millions of rows. An export can end early without an error, so its rows are counted against a COUNT of
 * the same query before the file is kept.
 */
export async function exportTsv({ select, where }: { select: string; where: string }, file: string): Promise<void> {
  const part = `${file}.part`;
  for (let attempt = 1; ; attempt++) {
    await downloadAnswer(`SELECT ${select} WHERE { ${where} }`, part);
    const [, [expected] = []] = await queryTsv(`SELECT (COUNT(*) AS ?rows) WHERE { SELECT ${select} WHERE { ${where} } }`);
    const rows = (await lineCount(part)) - 1;
    if (rows === Number(expected)) return rename(part, file);
    if (attempt === ATTEMPTS) throw new Error(`QLever's answer for ${file} ended early: ${rows} of ${expected} rows. Run again.`);
    await waitForBudget(`its answer for ${file} ended early (${rows} of ${expected} rows)`);
  }
}

/** Writes the answer to `part`; a connection lost partway leaves it short, which the row count then finds. */
async function downloadAnswer(sparql: string, part: string): Promise<void> {
  await writeFile(part, "");
  try {
    const response = await exportAnswer(sparql);
    await pipeline(Readable.fromWeb(response.body! as WebReadableStream), createWriteStream(part));
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    console.error(`  QLever: connection lost (${error.message})`);
  }
}

async function lineCount(file: string): Promise<number> {
  let lines = 0;
  for await (const chunk of createReadStream(file)) for (const byte of chunk as Buffer) if (byte === NEWLINE) lines++;
  return lines;
}

async function exportAnswer(sparql: string): Promise<Response> {
  let response = await get(sparql);
  for (let attempt = 1; response.status === TOO_MANY_REQUESTS && attempt < ATTEMPTS; attempt++) {
    const refusal = await response.text();
    if (refusal.includes(RAN_OUT_OF_BUDGET)) await waitForBudget("the query ran out of budget");
    else {
      const waitS = retryAfterS(refusal);
      console.error(`  QLever: over its query-time budget; retrying in ${waitS} s`);
      await pause(waitS * 1000);
    }
    response = await get(sparql);
  }
  if (!response.ok) throw new Error(`QLever query failed (${response.status} ${response.statusText}): ${(await response.text()).slice(0, 500)}`);
  return response;
}

// A query started with a little budget left runs out partway (a refusal, or an export cut short); retried at once it
// would spend that little again, so it waits for enough budget to come back (600 s an hour: 50 s in 300 s).
async function waitForBudget(why: string): Promise<void> {
  console.error(`  QLever: ${why}; waiting ${BUDGET_REFILL_WAIT_S} s for its query-time budget`);
  await pause(BUDGET_REFILL_WAIT_S * 1000);
}

const get = (sparql: string) =>
  fetch(`${ENDPOINT}?${new URLSearchParams({ query: `${PREFIXES}\n${sparql}`, action: "tsv_export" })}`, {
    headers: { "User-Agent": USER_AGENT },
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

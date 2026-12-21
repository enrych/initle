// Fetching a pack's items from the Wikidata Query Service (CC0 data), politely: a descriptive User-Agent with the
// project's public contact, one request at a time with a pause between, Retry-After honoured, and raw results cached
// (tools/import/.cache, gitignored) so building and tuning never re-query.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chunk } from "@initle/core";
import type { PackSpec } from "./packs";

export const USER_AGENT = "Initle importer (https://github.com/enrych/initle)";
const ENDPOINT = "https://query.wikidata.org/sparql";
/** Pause between requests. */
const GAP_MS = 2_000;
/** Items per details query. */
const DETAILS_BATCH = 250;
const CACHE_DIR = join(import.meta.dirname, "..", ".cache");

/** One Wikidata item, as fetched. */
export type RawItem = {
  /** "Q12345". */
  qid: string;
  /**
   * The title: its English Wikipedia article's title (a disambiguation like "(film)" is removed later), else its
   * English label. Wikipedia titles are the romanised ones (#82 D19): "Kabhi Khushi Kabhie Gham...", where the label
   * can be a translation ("Sometimes Happiness Sometimes Sadness...").
   */
  label: string;
  sitelinks: number;
  /** English description, if any. */
  description: string | null;
  /** Earliest year of the first of the pack's date properties that has one. */
  year: number | null;
  /** English names of the creators (director, performer, author …), sorted. */
  creators: string[];
  /** English names of the fallback property (e.g. TV network), sorted. */
  fallback: string[];
  /** Classes (P31) and forms (P7937, e.g. novel) as QIDs. */
  types: string[];
};

export type Cached = { pack: string; floor: number; fetchedAt: string; items: RawItem[] };

type Binding = Record<string, { value: string } | undefined>;

let lastRequest = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sparql(query: string): Promise<Binding[]> {
  for (let attempt = 1; ; attempt++) {
    const wait = lastRequest + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/sparql-results+json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ query }),
      signal: AbortSignal.timeout(120_000),
    }).catch((e: unknown) => e as Error);
    let status = res instanceof Error ? res.message : `${res.status} ${res.statusText}`;
    if (!(res instanceof Error) && res.ok) {
      // A query that outruns the service's 60 s limit (it depends on load) can end mid-stream with a 200: retried.
      const text = await res.text();
      try {
        return (JSON.parse(text) as { results: { bindings: Binding[] } }).results.bindings;
      } catch {
        status = "answer cut short (60 s limit?)";
        if (attempt >= 4) throw new Error(`Wikidata query failed (${status}): raise the floor or narrow the query`);
      }
    }
    if (attempt >= 4 || (!(res instanceof Error) && !res.ok && ![429, 500, 502, 503, 504].includes(res.status))) {
      throw new Error(`Wikidata query failed (${status})`);
    }
    const retryAfter = res instanceof Error || res.ok ? NaN : Number(res.headers.get("retry-after") ?? NaN);
    const ms = Math.max(Number.isFinite(retryAfter) ? retryAfter * 1000 : 0, 10_000 * attempt);
    console.error(`  Wikidata: ${status}; retrying in ${Math.round(ms / 1000)} s`);
    await sleep(ms);
  }
}

/**
 * Binds `out` to `node`'s English label, or else its "mul" label (the default for all languages: Wikidata drops the
 * English one when it's the same, e.g. most people's names).
 */
const englishName = (node: string, out: string) => {
  const v = out.slice(1);
  return `OPTIONAL { ${node} rdfs:label ?${v}En. FILTER(LANG(?${v}En) = "en") }
  OPTIONAL { ${node} rdfs:label ?${v}Mul. FILTER(LANG(?${v}Mul) = "mul") }
  BIND(COALESCE(?${v}En, ?${v}Mul) AS ${out})`;
};

const qidOf = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);
const list = (v: string | undefined) => [...new Set((v ?? "").split("|").filter(Boolean))].sort();

/** The pack's items at or above `floor` sitelinks with an English label: ids first, then details in batches. */
export async function fetchPack(spec: PackSpec, floor = spec.floor): Promise<RawItem[]> {
  // Ids only: joining labels here would outrun the service's 60 s limit for the big packs.
  const titles = await sparql(`SELECT ?item ?links WHERE {
  ${spec.where}
  ?item wikibase:sitelinks ?links. FILTER(?links >= ${floor})
}`);
  const byQid = new Map<string, RawItem>();
  for (const b of titles) {
    const qid = qidOf(b.item!.value);
    if (!byQid.has(qid)) {
      byQid.set(qid, { qid, label: "", sitelinks: Number(b.links!.value), description: null, year: null, creators: [], fallback: [], types: [] });
    }
  }
  console.error(`  ${spec.id}: ${byQid.size} items with ${floor}+ sitelinks; fetching details`);
  const qids = [...byQid.keys()];
  const years = spec.dateProps.map((p, n) => `(MIN(YEAR(?date${n})) AS ?year${n})`).join(" ");
  const dates = spec.dateProps.map((p, n) => `OPTIONAL { ?item wdt:${p} ?date${n}. }`).join("\n  ");
  for (const [k, part] of chunk(qids, DETAILS_BATCH).entries()) {
    const rows = await sparql(`SELECT ?item (SAMPLE(COALESCE(?enwiki, ?label)) AS ?title) ${years} (SAMPLE(?desc) AS ?description)
  (GROUP_CONCAT(DISTINCT ?creatorName; separator="|") AS ?creators)
  (GROUP_CONCAT(DISTINCT ?fallbackName; separator="|") AS ?fallback)
  (GROUP_CONCAT(DISTINCT STRAFTER(STR(?type), "entity/"); separator="|") AS ?types) WHERE {
  VALUES ?item { ${part.map((q) => `wd:${q}`).join(" ")} }
  ${englishName("?item", "?label")}
  FILTER(BOUND(?label))
  OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?enwiki. }
  ${dates}
  OPTIONAL { ?item schema:description ?desc. FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?item wdt:${spec.creatorProp} ?creator. ${englishName("?creator", "?creatorName")} }
  ${spec.fallbackProp ? `OPTIONAL { ?item wdt:${spec.fallbackProp} ?fb. ${englishName("?fb", "?fallbackName")} }` : ""}
  OPTIONAL { ?item wdt:P31|wdt:P7937 ?type. }
} GROUP BY ?item`);
    for (const b of rows) {
      const item = byQid.get(qidOf(b.item!.value));
      if (!item) continue;
      item.label = b.title!.value;
      const year = spec.dateProps.map((_, n) => b[`year${n}`]?.value).find(Boolean);
      item.year = year && Number.isFinite(Number(year)) ? Number(year) : null;
      item.description = b.description?.value ?? null;
      item.creators = list(b.creators?.value);
      item.fallback = list(b.fallback?.value);
      item.types = list(b.types?.value);
    }
    console.error(`  ${spec.id}: details ${Math.min((k + 1) * DETAILS_BATCH, qids.length)}/${qids.length}`);
  }
  return [...byQid.values()].filter((i) => i.label).sort((a, b) => b.sitelinks - a.sitelinks || Number(a.qid.slice(1)) - Number(b.qid.slice(1)));
}

const cachePath = (pack: string) => join(CACHE_DIR, `${pack}.json`);

/** The cached fetch of a pack, or null. */
export async function readCache(pack: string): Promise<Cached | null> {
  try {
    return JSON.parse(await readFile(cachePath(pack), "utf8")) as Cached;
  } catch {
    return null;
  }
}

/** Fetch a pack unless a cache at this floor (or lower) exists; `refresh` fetches anyway. */
export async function fetchCached(spec: PackSpec, { refresh = false, floor = spec.floor } = {}): Promise<Cached> {
  const cached = await readCache(spec.id);
  if (cached && !refresh && cached.floor <= floor) return cached;
  const items = await fetchPack(spec, floor);
  const out: Cached = { pack: spec.id, floor, fetchedAt: new Date().toISOString(), items };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cachePath(spec.id), JSON.stringify(out));
  return out;
}

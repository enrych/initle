// The wikidata source adapter: a pack's items from Wikidata, cached in tools/import/.cache (gitignored) so that
// building and tuning never query again. Ids come first (in pages), then the details in small batches.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chunk } from "@initle/core";
import { registerAdapter, type LoadOptions } from "./adapters";
import { fetchIds } from "./ids";
import { FORM_OF_WORK, INSTANCE_OF, wikidataSourceOf, type Pack } from "./packs";
import { sourceOf } from "./source";
import type { LoadedTitles, Title } from "./title";
import { createWikidataClient, englishName, itemNumberOf, qidOf, type Query, type Row } from "./wikidata";

export type RawItem = {
  /** "Q12345". */
  qid: string;
  /**
   * The title: its English Wikipedia article's title, else its English label. Wikipedia titles are the romanised
   * ones: "Kabhi Khushi Kabhie Gham...", where the label can be a translation.
   */
  label: string;
  sitelinks: number;
  /** English description, if any. */
  description: string | null;
  /** Earliest year of the first of the pack's date properties the item has. */
  year: number | null;
  /** English names of the people the hint names (director, performer, author…), sorted. */
  creators: string[];
  /** English names of the pack's fallback (e.g. TV network), sorted. */
  fallback: string[];
  /** Classes (instance of) and forms (e.g. novel), as ids. */
  types: string[];
};

/** `definition`: what the items were fetched with (definitionOf), so a changed pack is fetched again. */
export type CachedPack = { definition: string; floor: number; fetchedAt: string; items: RawItem[] };

const DETAILS_PER_QUERY = 250;
const CACHE_DIR = join(import.meta.dirname, "..", ".cache");

/**
 * Fewest sitelinks fetched: every title from here up is imported, though only those at a pack's bar are played.
 * The cache holds everything from here up, so a threshold can't go below it.
 */
export const FLOOR = 3;

registerAdapter({ key: "wikidata", measure: "sitelinks", floor: FLOOR, load: loadTitles });

/** The pack's items as titles: from the cache, or from Wikidata. */
async function loadTitles(pack: Pack, { floor = FLOOR, refresh = false }: LoadOptions): Promise<LoadedTitles> {
  const cached = await loadPack(pack, createWikidataClient(), { floor, refresh });
  return { fetchedAt: cached.fetchedAt, titles: cached.items.map(titleOf) };
}

export function titleOf(item: RawItem): Title {
  const { qid, sitelinks, ...rest } = item;
  return { source: sourceOf(qid), imdbId: null, ...rest, popularity: sitelinks };
}

/** Most sitelinks first; ties by item number, so the order is stable. */
const byPopularity = (a: RawItem, b: RawItem) => b.sitelinks - a.sitelinks || itemNumberOf(a.qid) - itemNumberOf(b.qid);

/**
 * The pack's items from the cache, if it was fetched as the pack is now and reaches down to `floor`; else from
 * Wikidata, cached for next time.
 */
export async function loadPack(pack: Pack, query: Query, { floor = FLOOR, refresh = false } = {}): Promise<CachedPack> {
  const definition = definitionOf(pack);
  const cached = await readCache(pack);
  if (cached && !refresh && cached.definition === definition && cached.floor <= floor) return cached;
  const fresh: CachedPack = { definition, floor, fetchedAt: new Date().toISOString(), items: await fetchPack(pack, floor, query) };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cachePath(pack.id), JSON.stringify(fresh));
  return fresh;
}

/** A fingerprint of the queries a pack's items are fetched with: its items, and the details its hint needs. */
export function definitionOf(pack: Pack): string {
  const { items, dates, by, fallback } = wikidataSourceOf(pack);
  // The shape caches were fingerprinted with before packs had sources: an unchanged pack keeps its cache.
  const fallbackShape = fallback ? { property: fallback, word: pack.hint.fallbackWord } : undefined;
  return createHash("sha256").update(JSON.stringify({ items, dates, by, fallback: fallbackShape })).digest("hex");
}

/** The pack's items with at least `floor` sitelinks and an English name, most popular first. */
export async function fetchPack(pack: Pack, floor: number, query: Query): Promise<RawItem[]> {
  const sitelinks = await fetchIds(pack, floor, query);
  console.error(`  ${pack.id}: ${sitelinks.size} items with ${floor}+ sitelinks; fetching details`);
  const items: RawItem[] = [];
  const qids = [...sitelinks.keys()];
  for (const [n, part] of chunk(qids, DETAILS_PER_QUERY).entries()) {
    for (const row of await query(detailsQuery(pack, part))) {
      const qid = qidOf(row.item!.value);
      const count = sitelinks.get(qid);
      if (count !== undefined) items.push(toItem(pack, qid, count, row));
    }
    console.error(`  ${pack.id}: details ${Math.min((n + 1) * DETAILS_PER_QUERY, qids.length)}/${qids.length}`);
  }
  return items.filter((i) => i.label).sort(byPopularity);
}

function detailsQuery(pack: Pack, qids: string[]): string {
  const { dates, by, fallback } = wikidataSourceOf(pack);
  const years = dates.map((_, n) => `(MIN(YEAR(?date${n})) AS ?year${n})`).join(" ");
  const dateValues = dates.map((property, n) => `OPTIONAL { ?item wdt:${property} ?date${n}. }`).join("\n  ");
  return `SELECT ?item (SAMPLE(COALESCE(?enwiki, ?label)) AS ?title) ${years} (SAMPLE(?desc) AS ?description)
  (GROUP_CONCAT(DISTINCT ?creatorName; separator="|") AS ?creators)
  (GROUP_CONCAT(DISTINCT ?fallbackName; separator="|") AS ?fallback)
  (GROUP_CONCAT(DISTINCT STRAFTER(STR(?type), "entity/"); separator="|") AS ?types) WHERE {
  VALUES ?item { ${qids.map((q) => `wd:${q}`).join(" ")} }
  ${englishName("?item", "?label")}
  FILTER(BOUND(?label))
  OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?enwiki. }
  ${dateValues}
  OPTIONAL { ?item schema:description ?desc. FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?item wdt:${by} ?creator. ${englishName("?creator", "?creatorName")} }
  ${fallback ? `OPTIONAL { ?item wdt:${fallback} ?fb. ${englishName("?fb", "?fallbackName")} }` : ""}
  OPTIONAL { ?item wdt:${INSTANCE_OF}|wdt:${FORM_OF_WORK} ?type. }
} GROUP BY ?item`;
}

function toItem(pack: Pack, qid: string, sitelinks: number, row: Row): RawItem {
  const year = wikidataSourceOf(pack).dates.map((_, n) => row[`year${n}`]?.value).find(Boolean);
  return {
    qid,
    label: row.title!.value,
    sitelinks,
    description: row.description?.value ?? null,
    year: year && Number.isFinite(Number(year)) ? Number(year) : null,
    creators: sortedList(row.creators?.value),
    fallback: sortedList(row.fallback?.value),
    types: sortedList(row.types?.value),
  };
}

/** "b|a|b" → ["a", "b"]. */
const sortedList = (joined: string | undefined) => [...new Set((joined ?? "").split("|").filter(Boolean))].sort();

const cachePath = (pack: string) => join(CACHE_DIR, `${pack}.json`);

/** The cached items, or null when there are none to use: no cache yet, or one that can't be read (said why). */
async function readCache(pack: Pack): Promise<CachedPack | null> {
  try {
    return JSON.parse(await readFile(cachePath(pack.id), "utf8")) as CachedPack;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`${pack.id}: the cache can't be read (${(e as Error).message}); fetching again.`);
    return null;
  }
}

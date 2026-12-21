// Step 1, fetch: a pack's items from Wikidata, cached in tools/import/.cache (gitignored) so that building and tuning
// never query again. Ids come first, then the details in small batches.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chunk } from "@initle/core";
import { fetchIdsInPages } from "./bulk";
import { FORM_OF_WORK, INSTANCE_OF, type Pack } from "./packs";
import { englishName, qidOf, query as wikidataQuery, type Query, type Row } from "./wikidata";

/** One Wikidata item, as fetched. */
export type RawItem = {
  /** "Q12345". */
  qid: string;
  /**
   * The title: its English Wikipedia article's title, else its English label. Wikipedia titles are the romanised
   * ones (#82 D19): "Kabhi Khushi Kabhie Gham...", where the label can be a translation.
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

export type CachedPack = { pack: string; floor: number; fetchedAt: string; items: RawItem[] };

const DETAILS_PER_QUERY = 250;
const CACHE_DIR = join(import.meta.dirname, "..", ".cache");

/** Most sitelinks first; ties by item number, so the order is stable. */
export const byPopularity = (a: RawItem, b: RawItem) => b.sitelinks - a.sitelinks || Number(a.qid.slice(1)) - Number(b.qid.slice(1));

/** `floor`: fetch down to this many sitelinks instead of the pack's floor (the full import, #144). */
export async function fetchStep(packs: Pack[], { refresh = false, bulk = false, floor }: { refresh?: boolean; bulk?: boolean; floor?: number } = {}): Promise<void> {
  for (const pack of packs) {
    const cached = await loadPack(pack, { floor: floor ?? pack.floor, refresh, bulk });
    const counts = pack.thresholds.map((t) => `≥${t}: ${cached.items.filter((i) => i.sitelinks >= t).length}`).join(", ");
    console.log(`${pack.id}: ${cached.items.length} items (≥${cached.floor} sitelinks, fetched ${cached.fetchedAt}); ${counts}`);
  }
}

/** The pack's items from the cache, if it reaches down to `floor`; else from Wikidata, cached for next time. */
export async function loadPack(pack: Pack, { floor = pack.floor, refresh = false, bulk = false } = {}): Promise<CachedPack> {
  const cached = await readCache(pack.id);
  if (cached && !refresh && cached.floor <= floor) return cached;
  const fresh: CachedPack = { pack: pack.id, floor, fetchedAt: new Date().toISOString(), items: await fetchPack(pack, floor, { bulk }) };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cachePath(pack.id), JSON.stringify(fresh));
  return fresh;
}

/** `bulk`: fetch the ids in pages, for lists too big for one answer. `query` and `pageSize` are for tests. */
type FetchOptions = { bulk?: boolean; query?: Query; pageSize?: number };

/** The pack's items with at least `floor` sitelinks and an English name, most popular first. */
export async function fetchPack(pack: Pack, floor: number, { bulk = false, query = wikidataQuery, pageSize }: FetchOptions = {}): Promise<RawItem[]> {
  const sitelinks = bulk ? await fetchIdsInPages(pack, floor, query, pageSize) : await fetchIds(pack, floor, query);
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

/** Item id → sitelinks, in one query. Ids only: joining labels here would outrun the 60 s limit for big packs. */
async function fetchIds(pack: Pack, floor: number, query: Query): Promise<Map<string, number>> {
  const rows = await query(`SELECT ?item ?links WHERE {
  ${pack.items}
  ?item wikibase:sitelinks ?links. FILTER(?links >= ${floor})
}`);
  return new Map(rows.map((row) => [qidOf(row.item!.value), Number(row.links!.value)]));
}

function detailsQuery(pack: Pack, qids: string[]): string {
  const { dates, by, fallback } = pack.hint;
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
  ${fallback ? `OPTIONAL { ?item wdt:${fallback.property} ?fb. ${englishName("?fb", "?fallbackName")} }` : ""}
  OPTIONAL { ?item wdt:${INSTANCE_OF}|wdt:${FORM_OF_WORK} ?type. }
} GROUP BY ?item`;
}

function toItem(pack: Pack, qid: string, sitelinks: number, row: Row): RawItem {
  const year = pack.hint.dates.map((_, n) => row[`year${n}`]?.value).find(Boolean);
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

async function readCache(pack: string): Promise<CachedPack | null> {
  try {
    return JSON.parse(await readFile(cachePath(pack), "utf8")) as CachedPack;
  } catch {
    return null;
  }
}

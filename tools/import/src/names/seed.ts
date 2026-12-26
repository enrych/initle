// The dev and test seed of the names index (#189): the best-known names of a few classes, built by the import's own
// rules (core nameSpellings) from live Wikidata and Wikipedia, written as SQL that the local and e2e D1 load. Never
// applied to production: the full import fills it there.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type IndexedName, indexName } from "./indexed-name";
import { namesSql } from "./names-sql";
import { qidOfIri, queryTsv, textOfLiteral } from "./qlever";
import { redirectsOf, viewsOf } from "./wikipedia-api";

export const SEED_FILE = join(import.meta.dirname, "..", "..", "..", "..", "apps", "server", "seeds", "names.sql");
/** What the seed was built from, so a change of rules rebuilds it without fetching again (`seed --refresh` does). */
const INPUTS_FILE = join(import.meta.dirname, "..", "..", ".cache", "names-seed", "inputs.json");

/** The classes sampled (Wikidata items an article is an instance of), across #135's kinds of proper names. */
const SEED_CLASSES = [
  { id: "Q5", label: "human" },
  { id: "Q11424", label: "film" },
  { id: "Q5398426", label: "television series" },
  { id: "Q482994", label: "album" },
  { id: "Q134556", label: "single" },
  { id: "Q7725634", label: "literary work" },
  { id: "Q7889", label: "video game" },
  { id: "Q215380", label: "musical group" },
  { id: "Q15632617", label: "fictional human" },
  { id: "Q515", label: "city" },
  { id: "Q6256", label: "country" },
  { id: "Q4830453", label: "business" },
  { id: "Q431289", label: "brand" },
  { id: "Q476028", label: "association football club" },
  { id: "Q8502", label: "mountain" },
  { id: "Q4022", label: "river" },
  { id: "Q18608583", label: "recurring sporting event" },
  { id: "Q11303", label: "skyscraper" },
] as const;
const PER_CLASS = 200;
/** The year of page views a name's fame counts, as the full import's (YYYYMMDD). */
const VIEWS_FROM = "20251201";
const VIEWS_TO = "20261130";

type SeedItem = { wikidataId: string; title: string; redirects: string[]; views: number };

export async function seedStep({ refresh }: { refresh: boolean }): Promise<void> {
  const items = refresh ? await fetchItems() : ((await readCachedItems()) ?? (await fetchItems()));
  const indexed = items.map((item) => indexName(item.wikidataId, item.title, item.redirects, item.views)).filter((name) => name !== null);
  await writeFile(SEED_FILE, seedSql(indexed));
  console.log(`Wrote ${SEED_FILE}: ${indexed.length} names, ${indexed.reduce((sum, n) => sum + n.spellings.length, 0)} spellings.`);
}

async function readCachedItems(): Promise<SeedItem[] | null> {
  try {
    return JSON.parse(await readFile(INPUTS_FILE, "utf8")) as SeedItem[];
  } catch {
    return null;
  }
}

async function fetchItems(): Promise<SeedItem[]> {
  const items = await bestKnownItems();
  console.log(`${items.length} items; fetching their redirects and page views…`);
  const redirects = await redirectsOf(items.map((item) => item.title));
  const fetched: SeedItem[] = [];
  for (const item of items) fetched.push({ ...item, redirects: redirects.get(item.title) ?? [], views: await viewsOf(item.title, VIEWS_FROM, VIEWS_TO) });
  await mkdir(join(INPUTS_FILE, ".."), { recursive: true });
  await writeFile(INPUTS_FILE, JSON.stringify(fetched));
  return fetched;
}

/** Each class's items with the most sitelinks that have an English Wikipedia article, each item once. */
async function bestKnownItems(): Promise<Pick<SeedItem, "wikidataId" | "title">[]> {
  const items = new Map<string, Pick<SeedItem, "wikidataId" | "title">>();
  for (const seedClass of SEED_CLASSES) {
    const [, ...rows] = await queryTsv(`SELECT ?item ?title WHERE {
  ?item wdt:P31 wd:${seedClass.id} ; wikibase:sitelinks ?links .
  ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title .
} ORDER BY DESC(?links) LIMIT ${PER_CLASS}`);
    for (const [iri, title] of rows) items.set(qidOfIri(iri!), { wikidataId: qidOfIri(iri!), title: textOfLiteral(title!) });
    console.log(`${seedClass.label}: ${rows.length}`);
  }
  return [...items.values()].sort((a, b) => Number(a.wikidataId.slice(1)) - Number(b.wikidataId.slice(1)));
}

function seedSql(indexed: readonly IndexedName[]): string {
  const header = [
    "-- The names index's dev and test seed (#189), written by `pnpm --filter @initle/import run names seed`: the best-known",
    "-- names of a few classes, with their redirects and a year of page views. Loaded into the local and e2e D1 only.",
  ];
  return [...header, ...namesSql(indexed)].join("\n") + "\n";
}

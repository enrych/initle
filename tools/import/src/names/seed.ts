// The dev and test seed of the names index: the best-known names of a few classes, built by the import's own
// rules (core spellingsOf) from live Wikidata and Wikipedia, written as SQL that the local and e2e D1 load. Never
// applied to production: the full import fills it there.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type IndexedName, indexName } from "./indexed-name";
import { namesSql } from "./names-sql";
import { itemNumberOfIri, queryTsv, textOfLiteral } from "./qlever";
import { isAliasRedirect } from "./alias-redirects";
import { categoriesOf, redirectsOf, viewsOf } from "./wikipedia-api";

export const SEED_FILE = join(import.meta.dirname, "..", "..", "..", "..", "apps", "server", "seeds", "names.sql");
/** What the seed was built from, so a change of rules rebuilds it without fetching again (`seed --refresh` does). */
const INPUTS_FILE = join(import.meta.dirname, "..", "..", ".cache", "names-seed", "inputs.json");

/** The classes sampled (Wikidata items an article is an instance of), across the kinds of proper names. */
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

type Redirect = { title: string; categories: string[] };
type SeedItem = { wikidataId: number; title: string; redirects: Redirect[]; views: number };

export async function seedStep({ refresh }: { refresh: boolean }): Promise<void> {
  const items = refresh ? await fetchItems() : ((await readCachedItems()) ?? (await fetchItems()));
  const indexed = items.map((item) => indexName(item.wikidataId, item.title, aliasesOf(item.redirects), item.views)).filter((name) => name !== null);
  await writeFile(SEED_FILE, seedSql(indexed));
  console.log(`Wrote ${SEED_FILE}: ${indexed.length} names, ${indexed.reduce((sum, n) => sum + n.spellings.length, 0)} spellings.`);
}

/** The redirects that are another name for the thing, by their redirect categories. */
const aliasesOf = (redirects: readonly Redirect[]) => redirects.filter((redirect) => isAliasRedirect(redirect.categories)).map((redirect) => redirect.title);

async function readCachedItems(): Promise<SeedItem[] | null> {
  try {
    return JSON.parse(await readFile(INPUTS_FILE, "utf8")) as SeedItem[];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

async function fetchItems(): Promise<SeedItem[]> {
  const items = await bestKnownItems();
  console.log(`${items.length} items; fetching their redirects, the redirects' categories and page views…`);
  const redirects = await redirectsOf(items.map((item) => item.title));
  const categories = await categoriesOf([...redirects.values()].flat());
  const fetched: SeedItem[] = [];
  for (const item of items) {
    const itemRedirects = (redirects.get(item.title) ?? []).map((title) => ({ title, categories: categories.get(title) ?? [] }));
    fetched.push({ ...item, redirects: itemRedirects, views: await viewsOf(item.title, VIEWS_FROM, VIEWS_TO) });
  }
  await mkdir(join(INPUTS_FILE, ".."), { recursive: true });
  await writeFile(INPUTS_FILE, JSON.stringify(fetched));
  return fetched;
}

/** Each class's items with the most sitelinks that have an English Wikipedia article, each item once. */
async function bestKnownItems(): Promise<Pick<SeedItem, "wikidataId" | "title">[]> {
  const items = new Map<number, Pick<SeedItem, "wikidataId" | "title">>();
  for (const seedClass of SEED_CLASSES) {
    const [, ...rows] = await queryTsv(`SELECT ?item ?title WHERE {
  ?item wdt:P31 wd:${seedClass.id} ; wikibase:sitelinks ?links .
  ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title .
} ORDER BY DESC(?links) LIMIT ${PER_CLASS}`);
    for (const [iri, title] of rows) items.set(itemNumberOfIri(iri!), { wikidataId: itemNumberOfIri(iri!), title: textOfLiteral(title!) });
    console.log(`${seedClass.label}: ${rows.length}`);
  }
  return [...items.values()].sort((a, b) => a.wikidataId - b.wikidataId);
}

function seedSql(indexed: readonly IndexedName[]): string {
  const header = [
    "-- The names index's dev and test seed, written by `pnpm --filter @initle/import run names seed`: the best-known",
    "-- names of a few classes, with their redirects and a year of page views. Loaded into the local and e2e D1 only.",
  ];
  return [...header, ...namesSql(indexed)].join("\n") + "\n";
}

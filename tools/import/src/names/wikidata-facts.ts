// What the reveal shows of a name beyond its spellings, from Wikidata: its kind (from its classes), a year and a
// country. Fetched from QLever with the classes, in the same parts, and cached in the run's directory.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { KIND_CLASSES, kindOf, type NameKind, OTHER_KIND } from "./name-kinds";
import { itemNumberOfIri, textOfLiteral } from "./qlever";
import { ENGLISH_ARTICLE, fetchOnce, INSTANCES_FILE, ITEM_PARTS, type ItemPart, tsvRows } from "./wikidata-classes";

/** A name's kind, year (negative before the common era) and country (ISO 3166-1 alpha-2), each null when unknown. */
export type ItemFacts = { kind: NameKind; year: number | null; country: string | null };

// The first of these an item has gives its year: a work's publication, a thing's founding, a person's birth, an
// event's start. Of several values of one, the earliest.
const YEAR_PROPERTIES = ["P577", "P571", "P569", "P580"];
// The first of these an item has gives its country: a work's origin, a person's citizenship, a place's country. Of
// several values of one, the first by code, so every build picks the same.
const COUNTRY_PROPERTIES = ["P495", "P27", "P17"];
const PROPERTY = "http://www.wikidata.org/prop/direct/";
const YEAR = /^"(-?\d+)-/;

export async function fetchFacts(dir: string): Promise<void> {
  const roots = KIND_CLASSES.flatMap((k) => k.classes.map((id) => `wd:${id}`)).join(" ");
  await fetchOnce(kindSubclassesFile(dir), { select: "?root ?class", where: `VALUES ?root { ${roots} } ?class wdt:P279* ?root` });
  const years = `{ VALUES ?property { ${YEAR_PROPERTIES.map((p) => `wdt:${p}`).join(" ")} } ?item ?property ?value }`;
  const countries = `{ VALUES ?property { ${COUNTRY_PROPERTIES.map((p) => `wdt:${p}`).join(" ")} } ?item ?property ?country . ?country wdt:P297 ?value }`;
  for (const part of ITEM_PARTS) await fetchOnce(factsFile(dir, part), { select: "?item ?property ?value", where: `${ENGLISH_ARTICLE} ${years} UNION ${countries} FILTER(${part.filter})` });
}

/** The facts of these items. */
export async function readFacts(dir: string, items: ReadonlySet<number>): Promise<Map<number, ItemFacts>> {
  const kinds = await readKinds(dir, items);
  const values = await readValues(dir, items);
  const facts = new Map<number, ItemFacts>();
  for (const item of items) {
    const itemValues = values.get(item);
    facts.set(item, { kind: kinds.get(item) ?? OTHER_KIND, year: yearOf(itemValues), country: countryOf(itemValues) });
  }
  return facts;
}

/** Each item's kind, from the classes it is an instance of. */
async function readKinds(dir: string, items: ReadonlySet<number>): Promise<Map<number, NameKind>> {
  const classKinds = await readClassKinds(dir);
  const fits = new Map<number, number[][]>();
  for await (const [itemIri, classIri] of tsvRows(join(dir, INSTANCES_FILE))) {
    const item = itemNumberOfIri(itemIri!);
    const kinds = classKinds.get(itemNumberOfIri(classIri!));
    if (items.has(item) && kinds) fits.set(item, [...(fits.get(item) ?? []), kinds]);
  }
  return new Map([...fits].map(([item, itemFits]) => [item, kindOf(itemFits)]));
}

/** Each class's kinds (indexes in KIND_CLASSES), from the kinds' subclasses. */
async function readClassKinds(dir: string): Promise<Map<number, number[]>> {
  const kindOfRoot = new Map(KIND_CLASSES.flatMap((k, index) => k.classes.map((id) => [Number(id.slice(1)), index] as const)));
  const classKinds = new Map<number, number[]>();
  for await (const [rootIri, classIri] of tsvRows(kindSubclassesFile(dir))) {
    const subclass = itemNumberOfIri(classIri!);
    classKinds.set(subclass, [...(classKinds.get(subclass) ?? []), kindOfRoot.get(itemNumberOfIri(rootIri!))!]);
  }
  return classKinds;
}

/** Each item's values of the year and country properties: "P569" → ["1961", …], "P27" → ["US"]. */
async function readValues(dir: string, items: ReadonlySet<number>): Promise<Map<number, Map<string, string[]>>> {
  const values = new Map<number, Map<string, string[]>>();
  for (const part of ITEM_PARTS) {
    for await (const [itemIri, propertyIri, value] of tsvRows(factsFile(dir, part))) {
      const item = itemNumberOfIri(itemIri!);
      if (!items.has(item)) continue;
      const property = propertyIri!.slice(PROPERTY.length + 1, -1);
      const text = YEAR_PROPERTIES.includes(property) ? YEAR.exec(value!)?.[1] : textOfLiteral(value!);
      if (!text) continue;
      const itemValues = values.get(item) ?? new Map<string, string[]>();
      itemValues.set(property, [...(itemValues.get(property) ?? []), text]);
      values.set(item, itemValues);
    }
  }
  return values;
}

function yearOf(values: ReadonlyMap<string, string[]> | undefined): number | null {
  const years = YEAR_PROPERTIES.map((property) => values?.get(property)).find((found) => found?.length);
  return years ? Math.min(...years.map(Number)) : null;
}

function countryOf(values: ReadonlyMap<string, string[]> | undefined): string | null {
  const countries = COUNTRY_PROPERTIES.map((property) => values?.get(property)).find((found) => found?.length);
  return countries ? [...countries].sort()[0]! : null;
}

export const factsFile = (dir: string, part: ItemPart) => join(dir, `facts-${String(part.number).padStart(2, "0")}.tsv`);
/** Named for the kinds' classes, so editing name-kinds.ts fetches their subclasses again. */
export const kindSubclassesFile = (dir: string) =>
  join(dir, `kind-subclasses-${createHash("sha256").update(JSON.stringify(KIND_CLASSES.map((k) => k.classes))).digest("hex").slice(0, 12)}.tsv`);

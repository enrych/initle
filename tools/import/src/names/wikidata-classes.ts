// Which Wikidata items are proper names: instances (P31) of an allowed class or of one of its subclasses, and of no
// denied one; an item that is itself a class (it has a P279, "subclass of") is a class item (dog, chair), never a
// name, unless it is an instance of a proper-name class (World War II, Christmas, JavaScript). Fetched from QLever as a
// few answers, cached in the run's directory; the classes' subclasses are fetched again when name-wikidata-classes.ts
// changes.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { ALLOWED_WIKIDATA_CLASSES, DENIED_WIKIDATA_CLASSES, type WikidataClass, PROPER_NAME_WIKIDATA_CLASSES } from "./name-wikidata-classes";
import { exportTsv, itemNumberOfIri, textOfLiteral } from "./qlever";

/** Items that are names, each with the allowed classes it's an instance of (by their index in ALLOWED_WIKIDATA_CLASSES). */
type NameItems = Map<number, number[]>;

// Wikidata now keeps a name that is the same in every language under "mul" rather than "en" ("Donald John Trump").
const ENGLISH_LANGUAGES = ["en", "mul"];
/** An item's English label wins over its "mul" one. */
const ENGLISH_TAG = '"@en';
export const ENGLISH_ARTICLE = "?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> .";

export async function fetchClasses(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await fetchOnce(join(dir, INSTANCES_FILE), { select: "?item ?class", where: `${ENGLISH_ARTICLE} ?item wdt:P31 ?class` });
  await fetchOnce(join(dir, CLASS_ITEMS_FILE), { select: "DISTINCT ?item", where: `${ENGLISH_ARTICLE} ?item wdt:P279 ?super` });
  const roots = [...ALLOWED_WIKIDATA_CLASSES, ...DENIED_WIKIDATA_CLASSES].map((c) => `wd:${c.id}`).join(" ");
  await fetchOnce(subclassesFile(dir), { select: "?root ?class", where: `VALUES ?root { ${roots} } ?class wdt:P279* ?root` });
  await fetchOnce(join(dir, LABELS_FILE), {
    select: "?item ?label",
    where: `${ENGLISH_ARTICLE} ?article schema:name ?title . FILTER(STRENDS(?title, ")")) ?item rdfs:label ?label . FILTER(LANG(?label) IN (${ENGLISH_LANGUAGES.map((language) => `"${language}"`).join(", ")}))`,
  });
  // QLever's @en@ form reads only one language's aliases, where a FILTER on LANG reads every language's.
  for (const part of ITEM_PARTS) {
    const englishAliases = ENGLISH_LANGUAGES.map((language) => `{ ?item @${language}@skos:altLabel ?alias }`).join(" UNION ");
    await fetchOnce(aliasesFile(dir, part), { select: "?item ?alias", where: `${ENGLISH_ARTICLE} ${englishAliases} FILTER(${part.filter})` });
  }
}

/** The items that are classes, such as dog or chair (they have a P279, "subclass of"). */
export async function readClassItems(dir: string): Promise<Set<number>> {
  const classItems = new Set<number>();
  for await (const [item] of tsvRows(join(dir, CLASS_ITEMS_FILE))) classItems.add(itemNumberOfIri(item!));
  return classItems;
}

/** Wikidata's English aliases of these items ("also known as"): curated names, beside Wikipedia's redirects. */
export async function readWikidataAliases(dir: string, items: ReadonlySet<number>): Promise<Map<number, string[]>> {
  const aliases = new Map<number, string[]>();
  for (const part of ITEM_PARTS) {
    for await (const [itemIri, alias] of tsvRows(aliasesFile(dir, part))) {
      const item = itemNumberOfIri(itemIri!);
      if (!items.has(item)) continue;
      const list = aliases.get(item);
      if (list) list.push(textOfLiteral(alias!));
      else aliases.set(item, [textOfLiteral(alias!)]);
    }
  }
  return aliases;
}

/** The English labels of the items whose article's title ends in brackets: they say whether the brackets are the name's. */
export async function readBracketLabels(dir: string): Promise<Map<number, string>> {
  const labels = new Map<number, string>();
  for await (const [itemIri, label] of tsvRows(join(dir, LABELS_FILE))) {
    const item = itemNumberOfIri(itemIri!);
    if (!labels.has(item) || label!.endsWith(ENGLISH_TAG)) labels.set(item, textOfLiteral(label!));
  }
  return labels;
}

/** The items that are names, and of those the ones only a proper-name class lets in (a class item or under a denied class). */
export type NameItemsRead = { items: NameItems; byProperNameClass: Set<number> };

/** The items that are names, read from the fetched answers. */
export async function readNameItems(dir: string, classItems: ReadonlySet<number>): Promise<NameItemsRead> {
  const { allowedRoots, denied, properNames } = await readSubclasses(dir);
  const items: NameItems = new Map();
  const deniedItems = new Set<number>();
  const properNameItems = new Set<number>();
  const classItemsFound = new Set<number>();
  for await (const [itemIri, classIri] of tsvRows(join(dir, INSTANCES_FILE))) {
    const item = itemNumberOfIri(itemIri!);
    const itemClass = itemNumberOfIri(classIri!);
    if (properNames.has(itemClass)) properNameItems.add(item);
    if (classItems.has(item)) classItemsFound.add(item);
    if (denied.has(itemClass)) deniedItems.add(item);
    const roots = allowedRoots.get(itemClass);
    if (roots) items.set(item, [...new Set([...(items.get(item) ?? []), ...roots])]);
  }
  const byProperNameClass = new Set<number>();
  for (const item of new Set([...classItemsFound, ...deniedItems])) {
    if (!properNameItems.has(item)) items.delete(item);
    else if (items.has(item)) byProperNameClass.add(item);
  }
  return { items, byProperNameClass };
}

/**
 * Each allowed class's subclasses (with the allowed classes they belong to), every denied class's, and the classes
 * whose instances are names even when class items or denied: a proper-name class's subclasses, but those of a denied class
 * below a proper-name class (an Olympic sporting event is a recurring sporting event, and still denied). A denied
 * class above one (language, above programming language) doesn't take them back.
 */
async function readSubclasses(dir: string): Promise<{ allowedRoots: Map<number, number[]>; denied: Set<number>; properNames: Set<number> }> {
  const allowedIndex = new Map(ALLOWED_WIKIDATA_CLASSES.map((c, i) => [classNumber(c), i]));
  const deniedRoots = new Set(DENIED_WIKIDATA_CLASSES.map(classNumber));
  const properNameRoots = new Set(PROPER_NAME_WIKIDATA_CLASSES.map(classNumber));
  const allowedRoots = new Map<number, number[]>();
  const deniedBelow = new Map<number, number[]>();
  const properNames = new Set<number>();
  for await (const [rootIri, classIri] of tsvRows(subclassesFile(dir))) {
    const root = itemNumberOfIri(rootIri!);
    const subclass = itemNumberOfIri(classIri!);
    if (deniedRoots.has(root)) deniedBelow.set(root, [...(deniedBelow.get(root) ?? []), subclass]);
    if (properNameRoots.has(root)) properNames.add(subclass);
    const index = allowedIndex.get(root);
    if (index !== undefined) allowedRoots.set(subclass, [...(allowedRoots.get(subclass) ?? []), index]);
  }
  const denied = new Set([...deniedBelow.values()].flat());
  for (const [root, subclasses] of deniedBelow) if (properNames.has(root)) for (const subclass of subclasses) properNames.delete(subclass);
  return { allowedRoots, denied, properNames };
}

export const INSTANCES_FILE = "instances.tsv";
// The cache's name from before entity classes: a new one would fetch it all again.
const CLASS_ITEMS_FILE = "kinds.tsv";
const LABELS_FILE = "bracket-labels-en-mul.tsv";
// An answer of millions of rows is fetched in parts, items by the first digit of their id, so each stays well inside
// QLever's time per query and its budget, and a part cut short is fetched again alone. The parts compare the id as
// text: QLever's comparison of IRIs (?item < wd:Q45) skips items it stores apart, without an error.
const ENTITY = "http://www.wikidata.org/entity/Q";
export type ItemPart = { number: number; filter: string };
export const ITEM_PARTS: ItemPart[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit, i) => ({
  number: i + 1,
  filter: `STRSTARTS(STR(?item), "${ENTITY}${digit}")`,
}));
const aliasesFile = (dir: string, part: ItemPart) => join(dir, `aliases-en-mul-${String(part.number).padStart(2, "0")}.tsv`);
/** Named for the classes asked about, so editing classes.ts fetches their subclasses again. */
export const subclassesFile = (dir: string) => join(dir, `subclasses-${classesHash()}.tsv`);
const classesHash = () =>
  createHash("sha256")
    .update(JSON.stringify([ALLOWED_WIKIDATA_CLASSES, DENIED_WIKIDATA_CLASSES].map((list: readonly WikidataClass[]) => list.map((c) => c.id))))
    .digest("hex")
    .slice(0, 12);

export async function fetchOnce(file: string, query: { select: string; where: string }): Promise<void> {
  try {
    await access(file);
    return;
  } catch {
    const started = Date.now();
    await exportTsv(query, file);
    console.log(`  ${file} (${Math.round((Date.now() - started) / 1000)} s)`);
  }
}

/** A TSV answer's rows, its header skipped. */
export async function* tsvRows(file: string): AsyncGenerator<string[]> {
  let header = true;
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (header) {
      header = false;
      continue;
    }
    if (line) yield line.split("\t");
  }
}

const classNumber = (nameClass: WikidataClass) => Number(nameClass.id.slice(1));

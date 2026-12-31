// Each item's entity class, from the Wikidata classes it is an instance of. The subclasses of the Wikidata classes in
// ENTITY_CLASS_WIKIDATA_CLASSES are fetched from QLever and cached in the run's directory.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { ENTITY_CLASS_WIKIDATA_CLASSES, type EntityClass, entityClassOf, OTHER_ENTITY_CLASS } from "./entity-classes";
import { itemNumberOfIri } from "./qlever";
import { fetchOnce, INSTANCES_FILE, tsvRows } from "./wikidata-classes";

export async function fetchEntityClassSubclasses(dir: string): Promise<void> {
  const roots = ENTITY_CLASS_WIKIDATA_CLASSES.flatMap((group) => group.wikidataClasses.map((id) => `wd:${id}`)).join(" ");
  await fetchOnce(entityClassSubclassesFile(dir), { select: "?root ?class", where: `VALUES ?root { ${roots} } ?class wdt:P279* ?root` });
}

/** The entity class of each of these items: "other" when its Wikidata classes fit none. */
export async function readEntityClasses(dir: string, items: ReadonlySet<number>): Promise<Map<number, EntityClass>> {
  const fitsOfWikidataClass = await readFitsOfWikidataClasses(dir);
  const fits = new Map<number, number[][]>();
  for await (const [itemIri, classIri] of tsvRows(join(dir, INSTANCES_FILE))) {
    const item = itemNumberOfIri(itemIri!);
    const classFits = fitsOfWikidataClass.get(itemNumberOfIri(classIri!));
    if (items.has(item) && classFits) fits.set(item, [...(fits.get(item) ?? []), classFits]);
  }
  return new Map([...items].map((item) => [item, fits.has(item) ? entityClassOf(fits.get(item)!) : OTHER_ENTITY_CLASS]));
}

/** Each Wikidata class's fits: the indexes in ENTITY_CLASS_WIKIDATA_CLASSES of the groups it is a subclass of. */
async function readFitsOfWikidataClasses(dir: string): Promise<Map<number, number[]>> {
  const groupOfRoot = new Map(ENTITY_CLASS_WIKIDATA_CLASSES.flatMap((group, index) => group.wikidataClasses.map((id) => [Number(id.slice(1)), index] as const)));
  const fits = new Map<number, number[]>();
  for await (const [rootIri, classIri] of tsvRows(entityClassSubclassesFile(dir))) {
    const subclass = itemNumberOfIri(classIri!);
    fits.set(subclass, [...(fits.get(subclass) ?? []), groupOfRoot.get(itemNumberOfIri(rootIri!))!]);
  }
  return fits;
}

/**
 * Named for the Wikidata classes, so adding or removing one fetches their subclasses again; reordering them doesn't.
 * The "kind-" prefix is the cache's name from before entity classes had theirs: a new one would fetch it all again.
 */
export const entityClassSubclassesFile = (dir: string) => join(dir, `kind-subclasses-${wikidataClassesHash()}.tsv`);
const wikidataClassesHash = () =>
  createHash("sha256")
    .update(JSON.stringify(ENTITY_CLASS_WIKIDATA_CLASSES.flatMap((group) => group.wikidataClasses).sort()))
    .digest("hex")
    .slice(0, 12);

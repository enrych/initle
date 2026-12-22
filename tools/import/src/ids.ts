// A pack's ids, in pages: every film worldwide (about 130k at 3+ sitelinks) is too big for one answer within the
// service's 60 s limit. Page n holds the items whose number ends in n. An item's number never changes, so an edit to
// Wikidata between pages can't move an item from one page to another, and no page needs ORDER BY or OFFSET: sorting
// the whole list for each page is what outran the limit. Each page still scans the whole list (about 20 s for every
// film), so there are few of them.
import { wikidataSourceOf, type Pack } from "./packs";
import { qidOf, type Query } from "./wikidata";

const LAST_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/** Item id → sitelinks, for the pack's items with at least `floor` sitelinks. */
export async function fetchIds(pack: Pack, floor: number, query: Query): Promise<Map<string, number>> {
  const sitelinks = new Map<string, number>();
  for (const lastDigit of LAST_DIGITS) {
    for (const row of await query(pageQuery(pack, floor, lastDigit))) sitelinks.set(qidOf(row.item!.value), Number(row.links!.value));
    console.error(`  ${pack.id}: ${sitelinks.size} ids so far`);
  }
  return sitelinks;
}

function pageQuery(pack: Pack, floor: number, lastDigit: string): string {
  return `SELECT DISTINCT ?item ?links WHERE {
  ${wikidataSourceOf(pack).items}
  ?item wikibase:sitelinks ?links. FILTER(?links >= ${floor})
  FILTER(STRENDS(STR(?item), "${lastDigit}"))
}`;
}

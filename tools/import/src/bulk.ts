// Bulk fetch, for lists too big for one answer (e.g. every film, for Daily 2.0's accepted answers, #135): the ids
// come in pages. Each page starts after the last item of the one before (ordered by item URI), not at an offset,
// so an edit to Wikidata between pages can't shift items into a page already read or past one not yet read.
import type { Pack } from "./packs";
import { qidOf, type Query } from "./wikidata";

const PAGE_SIZE = 10_000;

/** Item id → sitelinks, page by page. */
export async function fetchIdsInPages(pack: Pack, floor: number, query: Query, pageSize = PAGE_SIZE): Promise<Map<string, number>> {
  const sitelinks = new Map<string, number>();
  let after = "";
  for (;;) {
    const rows = await query(pageQuery(pack, floor, after, pageSize));
    for (const row of rows) sitelinks.set(qidOf(row.item!.value), Number(row.links!.value));
    console.error(`  ${pack.id}: ${sitelinks.size} ids so far`);
    if (rows.length < pageSize) return sitelinks;
    after = rows.at(-1)!.item!.value;
  }
}

function pageQuery(pack: Pack, floor: number, after: string, pageSize: number): string {
  return `SELECT DISTINCT ?item ?links WHERE {
  ${pack.items}
  ?item wikibase:sitelinks ?links. FILTER(?links >= ${floor})
  FILTER(STR(?item) > "${after}")
} ORDER BY STR(?item) LIMIT ${pageSize}`;
}

// Bulk mode against a small stand-in for the Wikidata Query Service: paged ids must give the same items as one query.
import { describe, expect, it } from "vitest";
import { fetchPack } from "../src/fetch";
import { findPack } from "../src/packs";
import type { Row } from "../src/wikidata";

const ENTITY = "http://www.wikidata.org/entity/";
// [item, sitelinks], with Q7 twice (as a song and as a single): a row per match, like the real service.
const MATCHES: [string, number][] = [["Q30", 12], ["Q7", 40], ["Q100", 25], ["Q7", 40], ["Q5", 30], ["Q2001", 11], ["Q48", 90]];
const NAMES: Record<string, string> = { Q30: "Ocean Song Again", Q7: "Second Hand Rain", Q100: "Late Summer Radio", Q5: "Night Bus Home", Q2001: "Paper Planes Tonight" };
// Q48 has no English name, so it's left out.

/** Answers the three kinds of query fetch sends: all ids, a page of ids, details. */
function service(sent: string[]) {
  return async (sparql: string): Promise<Row[]> => {
    sent.push(sparql);
    const row = ([qid, links]: [string, number]): Row => ({ item: { value: ENTITY + qid }, links: { value: String(links) } });
    if (sparql.includes("VALUES ?item")) {
      const asked = [...sparql.matchAll(/wd:(Q\d+)/g)].map((m) => m[1]!).filter((qid) => NAMES[qid]);
      return asked.map((qid) => ({ item: { value: ENTITY + qid }, title: { value: NAMES[qid]! }, year0: { value: "2001" }, creators: { value: "Kim Ray" } }));
    }
    const page = /FILTER\(STR\(\?item\) > "(.*)"\)[\s\S]*ORDER BY STR\(\?item\) LIMIT (\d+)/.exec(sparql);
    if (!page) return MATCHES.map(row);
    const [, after, limit] = page;
    const distinct = [...new Map(MATCHES.map((m) => [ENTITY + m[0], m])).values()];
    return distinct.filter(([qid]) => ENTITY + qid > after!).sort(([a], [b]) => ((ENTITY + a) < (ENTITY + b) ? -1 : 1)).slice(0, Number(limit)).map(row);
  };
}

describe("bulk fetch", () => {
  const songs = findPack("songs");

  it("pages through the ids in a stable order and gets the same items as one query", async () => {
    const oneQuery = await fetchPack(songs, 10, { query: service([]) });
    const sent: string[] = [];
    const paged = await fetchPack(songs, 10, { bulk: true, query: service(sent), pageSize: 2 });
    expect(paged).toEqual(oneQuery);
    expect(paged.map((i) => [i.qid, i.label, i.sitelinks])).toEqual([
      ["Q7", "Second Hand Rain", 40],
      ["Q5", "Night Bus Home", 30],
      ["Q100", "Late Summer Radio", 25],
      ["Q30", "Ocean Song Again", 12],
      ["Q2001", "Paper Planes Tonight", 11],
    ]);
    // Six distinct items in pages of two: three full pages and an empty one. Each page starts after the last.
    const pages = sent.filter((q) => q.includes("LIMIT"));
    expect(pages.map((q) => /> "(.*)"/.exec(q)![1])).toEqual(["", `${ENTITY}Q2001`, `${ENTITY}Q48`, `${ENTITY}Q7`]);
    expect(pages[0]).toContain(songs.items);
  });
});

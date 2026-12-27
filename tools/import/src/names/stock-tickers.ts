// Companies' stock tickers ("TSLA" of Tesla, Inc.), from Wikidata: the ticker symbol (P249) of each stock exchange
// listing (P414). A ticker is a code for traders, not a name players type, so an alias that is one is left out.
import { join } from "node:path";
import { matchKey } from "@initle/core";
import { itemNumberOfIri, textOfLiteral } from "./qlever";
import { ENGLISH_ARTICLE, fetchOnce, tsvRows } from "./wikidata-classes";

const TICKERS_FILE = "stock-tickers.tsv";

export async function fetchTickers(dir: string): Promise<void> {
  await fetchOnce(join(dir, TICKERS_FILE), { select: "?item ?ticker", where: `${ENGLISH_ARTICLE} ?item p:P414 ?listing . ?listing pq:P249 ?ticker` });
}

/** Each of these items' tickers, by match key. */
export async function readTickers(dir: string, items: ReadonlySet<number>): Promise<Map<number, Set<string>>> {
  const tickers = new Map<number, Set<string>>();
  for await (const [itemIri, ticker] of tsvRows(join(dir, TICKERS_FILE))) {
    const item = itemNumberOfIri(itemIri!);
    if (!items.has(item)) continue;
    tickers.set(item, new Set([...(tickers.get(item) ?? []), matchKey(textOfLiteral(ticker!))]));
  }
  return tickers;
}

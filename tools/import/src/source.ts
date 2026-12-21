// An imported puzzle's source (puzzles.source): the Wikidata item it was made from, as migration 0018's CHECK takes it.
import { itemNumberOf } from "./wikidata";

const PREFIX = "wikidata:";
const SOURCE = /^wikidata:Q[1-9][0-9]*$/;

export const sourceOf = (qid: string) => `${PREFIX}${qid}`;

export const qidOfSource = (source: string) => source.slice(PREFIX.length);

export const sourceItemNumber = (source: string) => itemNumberOf(qidOfSource(source));

export const isSource = (text: string) => SOURCE.test(text);

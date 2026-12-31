import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_WIKIDATA_CLASSES, DENIED_WIKIDATA_CLASSES } from "../src/names/name-wikidata-classes";
import { readClassItems, readNameItems, subclassesFile } from "../src/names/wikidata-classes";

const iri = (q: number) => `<http://www.wikidata.org/entity/Q${q}>`;
const classNumber = (id: string) => Number(id.slice(1));
const allowed = (id: string) => ALLOWED_WIKIDATA_CLASSES.findIndex((c) => c.id === id);

// Made-up items shaped like the class items that leaked into the first seed, and like real names.
const ORGANIZATION = classNumber("Q43229");
const CREATIVE_WORK = classNumber("Q17537576");
const HUMAN = classNumber("Q5");
const BUSINESS = 900_001;
const LITERARY_WORK = 900_002;
const SOFTWARE_CATEGORY = 900_003;
const FOOD = 900_004;
const WIKIMEDIA_INTERNAL_ITEM = classNumber(DENIED_WIKIDATA_CLASSES.find((c) => c.label === "Wikimedia internal item")!.id);
const LIST_ARTICLE = 900_005;
const WAR = classNumber("Q198");
const WORLD_WAR = 900_006;
const PROGRAMMING_LANGUAGE = classNumber("Q9143");
const LANGUAGE = classNumber(DENIED_WIKIDATA_CLASSES.find((c) => c.label === "language")!.id);
const HOLIDAY = classNumber("Q1445650");
const RECURRING_SPORTING_EVENT = classNumber("Q18608583");
const OLYMPIC_SPORTING_EVENT = classNumber(DENIED_WIKIDATA_CLASSES.find((c) => c.label === "Olympic sporting event")!.id);

const ITEMS = {
  recordLabel: 1, // an instance of business, and a subclass of it: a class item
  enterpriseResourcePlanning: 2, // an instance of a software category, and a subclass of software
  kobeBeef: 3, // a class of food
  jatakaTales: 4, // an instance of literary work, and a subclass of it
  sonyMusic: 5, // one business
  douglasAdams: 6,
  theHitchhikersGuide: 7, // one literary work
  listOfNovels: 8, // a list article: a literary work's subclass would let it in, the denied class keeps it out
  worldWarII: 9, // an instance of world war (a war), and a subclass of war: a class item, but of a proper-name class
  python: 10, // an instance of programming language, which is a language (denied)
  publicHoliday: 11, // a subclass of holiday, and an instance of nothing: a class item
  athleticsAt2008Olympics: 12, // an Olympic sporting event (denied), which is a recurring sporting event
};

const instances: [number, number][] = [
  [ITEMS.recordLabel, BUSINESS],
  [ITEMS.enterpriseResourcePlanning, SOFTWARE_CATEGORY],
  [ITEMS.kobeBeef, FOOD],
  [ITEMS.jatakaTales, LITERARY_WORK],
  [ITEMS.sonyMusic, BUSINESS],
  [ITEMS.douglasAdams, HUMAN],
  [ITEMS.theHitchhikersGuide, LITERARY_WORK],
  [ITEMS.listOfNovels, LITERARY_WORK],
  [ITEMS.listOfNovels, LIST_ARTICLE],
  [ITEMS.worldWarII, WORLD_WAR],
  [ITEMS.python, PROGRAMMING_LANGUAGE],
  [ITEMS.athleticsAt2008Olympics, OLYMPIC_SPORTING_EVENT],
];
const classesThemselves = [ITEMS.recordLabel, ITEMS.enterpriseResourcePlanning, ITEMS.kobeBeef, ITEMS.jatakaTales, ITEMS.worldWarII, ITEMS.publicHoliday];
const subclasses: [number, number][] = [
  [ORGANIZATION, ORGANIZATION],
  [ORGANIZATION, BUSINESS],
  [CREATIVE_WORK, CREATIVE_WORK],
  [CREATIVE_WORK, LITERARY_WORK],
  [HUMAN, HUMAN],
  [WIKIMEDIA_INTERNAL_ITEM, LIST_ARTICLE],
  [WAR, WAR],
  [WAR, WORLD_WAR],
  [PROGRAMMING_LANGUAGE, PROGRAMMING_LANGUAGE],
  [LANGUAGE, PROGRAMMING_LANGUAGE],
  [HOLIDAY, HOLIDAY],
  [RECURRING_SPORTING_EVENT, RECURRING_SPORTING_EVENT],
  [RECURRING_SPORTING_EVENT, OLYMPIC_SPORTING_EVENT],
  [OLYMPIC_SPORTING_EVENT, OLYMPIC_SPORTING_EVENT],
];

async function nameItemsOfAnswers() {
  const dir = await fetchedAnswers();
  return readNameItems(dir, await readClassItems(dir));
}

async function fetchedAnswers(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "names-classes-"));
  await writeFile(join(dir, "instances.tsv"), ["?item\t?class", ...instances.map(([item, c]) => `${iri(item)}\t${iri(c)}`)].join("\n"));
  await writeFile(join(dir, "kinds.tsv"), ["?item", ...classesThemselves.map(iri)].join("\n"));
  await writeFile(subclassesFile(dir), ["?root\t?class", ...subclasses.map(([root, c]) => `${iri(root)}\t${iri(c)}`)].join("\n"));
  return dir;
}

describe("which Wikidata items are names", () => {
  it("takes instances of an allowed class or its subclasses, and leaves out items that are classes themselves", async () => {
    const { items } = await nameItemsOfAnswers();
    expect([...items.keys()].sort((a, b) => a - b)).toEqual([ITEMS.sonyMusic, ITEMS.douglasAdams, ITEMS.theHitchhikersGuide, ITEMS.worldWarII, ITEMS.python]);
  });

  it("takes an instance of a proper-name class even when it is a class itself or under a denied class, never its subclasses", async () => {
    const { items, byProperNameClass } = await nameItemsOfAnswers();
    expect([...byProperNameClass].sort((a, b) => a - b)).toEqual([ITEMS.worldWarII, ITEMS.python]);
    expect(items.get(ITEMS.worldWarII)).toEqual([allowed("Q198")]);
    expect(items.has(ITEMS.publicHoliday)).toBe(false);
    expect(items.has(ITEMS.athleticsAt2008Olympics)).toBe(false);
  });

  it("names the allowed classes each one is an instance of", async () => {
    const { items } = await nameItemsOfAnswers();
    expect(items.get(ITEMS.sonyMusic)).toEqual([allowed("Q43229")]);
    expect(items.get(ITEMS.theHitchhikersGuide)).toEqual([allowed("Q17537576")]);
  });
});

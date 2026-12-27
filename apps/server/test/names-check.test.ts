// Answer checking (#190), through the names feature's public functions, on the dev seed of real names plus the made-up
// names each test adds.
import { DAY_MS, ENTRY_MAX_LENGTH, soundKey } from "@initle/core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type EntryCheck, SOUND_ALIKES_MAX, checkEntry } from "../src/names/entry-check";
import { FAMOUS_MISSED_MAX, famousMissed } from "../src/names/famous-missed";
import { REVIEW_ONE_OFF_DAYS, REVIEW_PRUNED_PER_RUN, pruneReviewQueue, recordReport } from "../src/names/review-queue";
import { addName, countingDb, db, loadNamesSeed } from "./helpers";

const NOT_COUNTED: EntryCheck = { result: "not_counted" };
const AT = 1_800_000_000_000;
/** Check `text` for `initials` on `on`, as a game does for an entry typed at `at`. */
const check = (on: D1Database, initials: string, text: string, at = AT) => checkEntry(on, { initials, text }, at);

const FIRST_MADE_UP_WIKIDATA_ID = 2_000_000_000;
let wikidataId = FIRST_MADE_UP_WIKIDATA_ID;
const WELL_KNOWN = 500_000;
const OBSCURE = 5_000;
/** A made-up name, added to the index: well known unless given another fame. */
const add = (name: string, fame = WELL_KNOWN, alternateNames: string[] = []) => addName(++wikidataId, name, fame, alternateNames);

const idOf = async (name: string, fame?: number) =>
  (await db.prepare("SELECT id FROM names WHERE name = ?1 AND (?2 IS NULL OR fame = ?2)").bind(name, fame ?? null).first<{ id: number }>())!.id;

const allow = (initials: string, matchKey: string, nameId: number) => db.prepare("INSERT INTO name_rulings (initials, match_key, ruling, name_id) VALUES (?, ?, 'allow', ?)").bind(initials, matchKey, nameId).run();
const deny = (initials: string, matchKey: string) => db.prepare("INSERT INTO name_rulings (initials, match_key, ruling) VALUES (?, ?, 'deny')").bind(initials, matchKey).run();

const reviews = () => db.prepare("SELECT * FROM entry_reviews ORDER BY kind, initials, text").all<Record<string, unknown>>().then((r) => r.results);

beforeAll(loadNamesSeed);

// One database for the whole file: each test leaves the seed as it found it.
afterEach(async () => {
  vi.restoreAllMocks();
  await db.batch([
    db.prepare("DELETE FROM name_rulings"),
    db.prepare("DELETE FROM entry_reviews"),
    db.prepare("DELETE FROM names WHERE wikidata_id > ?").bind(FIRST_MADE_UP_WIKIDATA_ID),
    db.prepare("UPDATE name_settings SET well_known_fame = 100000"),
  ]);
});

describe("an entry that spells a name", () => {
  it("is accepted however it is spaced, dotted or capitalised", async () => {
    const taylorSwift = { result: "accepted", nameId: await idOf("Taylor Swift"), name: "Taylor Swift", spelling: "Taylor Swift" };
    for (const typed of ["Taylor Swift", "taylor swift", "TAYLOR  SWIFT", "taylorswift", " Taylor-Swift! "]) expect(await check(db, "TS", typed), typed).toEqual(taylorSwift);
  });

  it("is accepted by an alternate name, as the name it is one for", async () => {
    expect(await check(db, "KOP", "King of Pop")).toMatchObject({ result: "accepted", nameId: await idOf("Michael Jackson"), name: "Michael Jackson" });
    expect(await check(db, "B", "Bombay")).toMatchObject({ result: "accepted", nameId: await idOf("Mumbai"), name: "Mumbai" });
  });

  it("is spelt as the alternate name it matched, written as the index has it, however it was typed", async () => {
    const id = await add("Hippo Quillon", WELL_KNOWN, ["Quintus Zeno"]);
    const quintusZeno = { result: "accepted", nameId: id, name: "Hippo Quillon", spelling: "Quintus Zeno" };
    for (const typed of ["Quintus Zeno", "quintus zeno", "QUINTUSZENO"]) expect(await check(db, "QZ", typed), typed).toEqual(quintusZeno);
    expect(await check(db, "HQ", "hippo quillon")).toEqual({ ...quintusZeno, spelling: "Hippo Quillon" });
  });

  it("is accepted under each reading of a hyphenated name", async () => {
    const spiderMan = { result: "accepted", nameId: await idOf("Spider-Man"), name: "Spider-Man", spelling: "Spider-Man" };
    expect(await check(db, "SM", "Spider Man")).toEqual(spiderMan);
    expect(await check(db, "S", "spiderman")).toEqual(spiderMan);
  });

  it("is credited to the most famous name when several are spelt that way", async () => {
    const film = await idOf("Barbie", 1286047);
    expect(await check(db, "B", "Barbie")).toEqual({ result: "accepted", nameId: film, name: "Barbie", spelling: "Barbie" });
  });

  it("is not counted under other initials", async () => {
    expect(await check(db, "MJ", "Taylor Swift")).toEqual(NOT_COUNTED);
    expect(await check(db, "T", "Taylor Swift")).toEqual(NOT_COUNTED);
  });

  it("is not counted, and not corrected, when no name is written like it: no letters, a digit, another script", async () => {
    const { db: counted, trips } = countingDb(db);
    const typed = ["?!", "Taylor Swift 2", "Taylor Sw1ft", "Тейлор Свифт"];
    for (const text of typed) expect(await check(counted, "TS", text), text).toEqual(NOT_COUNTED);
    // Nothing is looked up for them; each is queued, as what players type is what the owner wants to see.
    expect(trips).toMatchObject({ n: typed.length, statements: typed.length });
    expect((await reviews()).map((r) => r.text).sort()).toEqual(["?!", "taylor sw1ft", "taylor swift 2", "Тейлор Свифт"].sort());
  });

  it("takes one D1 trip", async () => {
    const { db: counted, trips } = countingDb(db);
    await check(counted, "TS", "Taylor Swift");
    expect(trips.n).toBe(1);
  });

  it("is not counted, without reading anything, when it is no entry: blank, or longer than an entry may be", async () => {
    const { db: counted, trips } = countingDb(db);
    for (const typed of ["", "   ", `Taylor Swift${" and Friends".repeat(7)}`]) expect(await check(counted, "TS", typed), typed).toEqual(NOT_COUNTED);
    expect(trips.n).toBe(0);
    expect(await reviews()).toEqual([]);
    expect(await check(db, "TS", "  Taylor Swift  ")).toMatchObject({ result: "accepted" });
  });
});

describe("a misspelt entry", () => {
  it("is corrected to the one name a slip away: a letter wrong, missing, added or swapped", async () => {
    const taylorSwift = { result: "corrected", nameId: await idOf("Taylor Swift"), name: "Taylor Swift", spelling: "Taylor Swift" };
    for (const typed of ["Taylor Swiff", "Talor Swift", "Taylor Swifft", "Tyalor Swift", "Baylor Swift"]) expect(await check(db, "TS", typed), typed).toEqual(taylorSwift);
  });

  it("is corrected to the one name that sounds the same and is spelt much alike", async () => {
    expect(soundKey("taylerswifft")).toBe(soundKey("taylorswift"));
    expect(await check(db, "TS", "Tayler Swifft")).toMatchObject({ result: "corrected", name: "Taylor Swift" });
    expect(soundKey("mikaeljakson")).toBe(soundKey("michaeljackson"));
    expect(await check(db, "MJ", "Mikael Jakson")).toMatchObject({ result: "corrected", name: "Michael Jackson" });
  });

  it("is accepted when the correction is sent back", async () => {
    const correction = await check(db, "TS", "Tailor Swift");
    expect(correction).toMatchObject({ result: "corrected", name: "Taylor Swift" });
    const { nameId, name } = correction as Extract<EntryCheck, { result: "corrected" }>;
    expect(await check(db, "TS", name)).toEqual({ result: "accepted", nameId, name, spelling: name });
  });

  it("is corrected to a spelling several names share: they are one correction", async () => {
    expect(await check(db, "B", "Barbei")).toEqual({ result: "corrected", nameId: await idOf("Barbie", 1286047), name: "Barbie", spelling: "Barbie" });
  });

  it("is not corrected when two letters are wrong and it doesn't sound the same", async () => {
    expect(soundKey("tailorswiff")).not.toBe(soundKey("taylorswift"));
    expect(await check(db, "TS", "Tailor Swiff")).toEqual(NOT_COUNTED);
  });

  it("is not corrected when it only sounds the same: most of its letters differ", async () => {
    expect(soundKey("tlrswft")).toBe(soundKey("taylorswift"));
    expect(await check(db, "TS", "Tlr Swft")).toEqual(NOT_COUNTED);
  });

  it("is never corrected from the start of a name, even one letter short of it", async () => {
    for (const typed of ["Taylor Swif", "Taylor Sw", "Taylor", "Tay"]) expect(await check(db, "TS", typed), typed).toEqual(NOT_COUNTED);
    expect(await check(db, "MJ", "Michael Jackso")).toEqual(NOT_COUNTED);
  });

  it("is not corrected to a name of four letters or fewer, however long the entry", async () => {
    expect(await check(db, "D", "Dune")).toMatchObject({ result: "accepted" });
    for (const typed of ["Dunn", "Duen", "Dne", "Dunes", "Dunne", "Duune"]) expect(await check(db, "D", typed), typed).toEqual(NOT_COUNTED);
    await add("Nike");
    await add("Cher");
    expect(await check(db, "N", "Nikes")).toEqual(NOT_COUNTED);
    expect(await check(db, "C", "Chera")).toEqual(NOT_COUNTED);
  });

  it("is not corrected when it is four letters or fewer itself", async () => {
    await add("Paris Qx");
    expect(await check(db, "PQ", "Pari Qx")).toMatchObject({ result: "corrected", name: "Paris Qx" });
    await add("Zorba");
    expect(await check(db, "Z", "Zrba")).toEqual(NOT_COUNTED);
  });

  it("is not corrected when two names are a slip away", async () => {
    await add("Marla Pentek");
    await add("Marlo Pentek");
    expect(await check(db, "MP", "Marle Pentek")).toEqual(NOT_COUNTED);
  });

  it("is corrected to the name a slip away when another only sounds the same", async () => {
    await add("Mariana Velasco");
    await add("Mariane Velazko");
    expect(soundKey("marianevelazko")).toBe(soundKey("marianavelasko"));
    expect(await check(db, "MV", "Mariana Velasko")).toMatchObject({ result: "corrected", name: "Mariana Velasco" });
  });

  it("is corrected to the closer of two names that sound the same", async () => {
    await add("Sheila Mcalister");
    await add("Sheela Mcalester");
    expect(soundKey("sheilamcalister")).toBe(soundKey("shelamcalistar"));
    expect(soundKey("sheelamcalester")).toBe(soundKey("shelamcalistar"));
    expect(await check(db, "SM", "Shela Mcalistar")).toMatchObject({ result: "corrected", name: "Sheila Mcalister" });
  });

  it("is not corrected when two names sound the same and are equally close", async () => {
    await add("Lorene Castellano");
    await add("Lorien Castelanno");
    expect(soundKey("lorenecastellano")).toBe(soundKey("loreencastelano"));
    expect(soundKey("loriencastelanno")).toBe(soundKey("loreencastelano"));
    expect(await check(db, "LC", "Loreen Castelano")).toEqual(NOT_COUNTED);
  });

  it("is corrected to a sound-alike however many names share its spelling", async () => {
    for (let namesake = 0; namesake < SOUND_ALIKES_MAX + 50; namesake++) await add("Shawn Mcallister");
    expect(soundKey("shonmcalistar")).toBe(soundKey("shawnmcallister"));
    expect(await check(db, "SM", "Shon Mcalistar")).toMatchObject({ result: "corrected", name: "Shawn Mcallister" });
  });

  it("is not corrected by sound when more spellings sound the same than can be told apart", async () => {
    const vowels = [..."aeiou"];
    const soundAlikes = vowels.flatMap((a) => vowels.flatMap((b) => vowels.flatMap((c) => vowels.map((d) => `B${a}n${b} R${c}l${d}`))));
    for (const name of soundAlikes.slice(0, SOUND_ALIKES_MAX)) await add(name);
    expect(await check(db, "BR", "Baana Raala")).toMatchObject({ result: "corrected", name: "Bana Rala" });
    await add(soundAlikes[SOUND_ALIKES_MAX]!);
    expect(await check(db, "BR", "Baana Raala")).toEqual(NOT_COUNTED);
  });

  it("is never corrected to a name that isn't well known: an obscure name must be typed right", async () => {
    const johnSmith = await add("John Smith", OBSCURE);
    await add("Bon Roy", OBSCURE);
    await add("Shaun Mcallister", OBSCURE);
    expect(await check(db, "JS", "Jon Smith")).toEqual(NOT_COUNTED);
    expect(await check(db, "BR", "Ron Roy")).toEqual(NOT_COUNTED);
    expect(await check(db, "BR", "Rob Roy")).toEqual(NOT_COUNTED);
    expect(soundKey("shawnmcalister")).toBe(soundKey("shaunmcallister"));
    expect(await check(db, "SM", "Shawn Mcalister")).toEqual(NOT_COUNTED);
    expect(await check(db, "JS", "John Smith")).toEqual({ result: "accepted", nameId: johnSmith, name: "John Smith", spelling: "John Smith" });
  });

  it("is corrected to the well-known name when an obscure one shares its spelling or is as close", async () => {
    await add("John Smith", OBSCURE);
    const famous = await add("John Smith");
    expect(await check(db, "JS", "Jon Smith")).toEqual({ result: "corrected", nameId: famous, name: "John Smith", spelling: "John Smith" });
    await add("Marla Pentek");
    await add("Marlo Pentek", OBSCURE);
    expect(await check(db, "MP", "Marle Pentek")).toMatchObject({ result: "corrected", name: "Marla Pentek" });
  });

  it("follows the owner's bar for well known", async () => {
    await add("Bon Roy", OBSCURE);
    await db.prepare("UPDATE name_settings SET well_known_fame = ?").bind(OBSCURE).run();
    expect(await check(db, "BR", "Ron Roy")).toMatchObject({ result: "corrected", name: "Bon Roy" });
  });

  it("is not corrected to an alternate name: only a name written that way can be shown", async () => {
    expect(await check(db, "B", "Bombey")).toEqual(NOT_COUNTED);
    expect(await check(db, "KOP", "King of Pap")).toEqual(NOT_COUNTED);
  });

  it("is corrected under the round's initials only", async () => {
    expect(await check(db, "MJ", "Tailor Swift")).toEqual(NOT_COUNTED);
  });

  it("is not matched to other names by having no sound, as WWE has none", async () => {
    await add("Wwewwe");
    expect(soundKey("wwewwe")).toBe("");
    expect(soundKey("wwiwwi")).toBe("");
    expect(await check(db, "W", "WWE")).toMatchObject({ result: "accepted", name: "WWE" });
    expect(await check(db, "W", "Wwiwwi")).toEqual(NOT_COUNTED);
    expect(await check(db, "W", "Wwewwi")).toMatchObject({ result: "corrected", name: "Wwewwe" });
  });

  it("takes three D1 trips when nothing is near and four for a correction, the last one queueing it", async () => {
    const { db: counted, trips } = countingDb(db);
    await check(counted, "TS", "Nobody At All");
    expect(trips.n).toBe(3);
    await check(counted, "TS", "Tailor Swift");
    expect(trips.n).toBe(7);
  });

  it("is searched for only from 5 to 40 letters: a shorter or longer entry is looked up once, then queued", async () => {
    await add("Qadir");
    await add(`Q${"a".repeat(39)}`);
    await add(`Z${"a".repeat(40)}`);
    expect(await check(db, "Q", "Qadyr")).toMatchObject({ result: "corrected", name: "Qadir" });
    expect(await check(db, "Q", `Q${"a".repeat(38)}e`)).toMatchObject({ result: "corrected" });
    const { db: counted, trips } = countingDb(db);
    expect(await check(counted, "Q", "Qadr")).toEqual(NOT_COUNTED);
    expect(await check(counted, "Z", `Z${"a".repeat(39)}e`)).toEqual(NOT_COUNTED);
    expect(trips).toMatchObject({ n: 4, statements: 6 });
  });

  it("does bounded work on the longest entry, whatever its letters expand to", async () => {
    const expanding = "ß & æ ".repeat(13) + "ß";
    expect(expanding).toHaveLength(ENTRY_MAX_LENGTH - 1);
    const letters = "a".repeat(40);
    const { db: counted, trips } = countingDb(db);
    expect(await check(counted, "SAA", expanding)).toEqual(NOT_COUNTED);
    // The exact check's two statements, and the queue's one.
    expect(trips).toMatchObject({ n: 2, statements: 3 });
    expect(await check(counted, "A", letters)).toEqual(NOT_COUNTED);
    // 40 letters have 2,185 slips: 23 statements of up to 98 keys and the sound-alikes, between the exact check's two and the queue's one.
    expect(trips.n).toBe(5);
    expect(trips.statements).toBeLessThanOrEqual(3 + 2 + 24 + 1);
    expect(trips.rowsRead).toBeLessThanOrEqual(10);
  });
});

describe("the owner's rulings", () => {
  it("allow a spelling the index doesn't have, as the name it is ruled to be", async () => {
    const taylorSwift = await idOf("Taylor Swift");
    expect(await check(db, "TS", "T Swift")).toEqual(NOT_COUNTED);
    await allow("TS", "tswift", taylorSwift);
    expect(await check(db, "TS", "T. Swift")).toEqual({ result: "accepted", nameId: taylorSwift, name: "Taylor Swift", spelling: "Taylor Swift" });
  });

  it("allow before the index is read: the ruled name is credited, not the most famous", async () => {
    const doll = await idOf("Barbie", 472181);
    await allow("B", "barbie", doll);
    expect(await check(db, "B", "Barbie")).toEqual({ result: "accepted", nameId: doll, name: "Barbie", spelling: "Barbie" });
  });

  it("deny a spelling the index has: not counted, and never offered as a correction", async () => {
    await add("Golden Retriever");
    expect(await check(db, "GR", "Golden Retriever")).toMatchObject({ result: "accepted" });
    expect(await check(db, "GR", "Golden Retreiver")).toMatchObject({ result: "corrected" });
    await deny("GR", "goldenretriever");
    expect(await check(db, "GR", "Golden Retriever")).toEqual(NOT_COUNTED);
    expect(await check(db, "GR", "Golden Retreiver")).toEqual(NOT_COUNTED);
  });

  it("deny one spelling only: the name still counts by its others", async () => {
    const id = await add("Golden Retriever", WELL_KNOWN, ["Goldie Retriever"]);
    await deny("GR", "goldenretriever");
    expect(await check(db, "GR", "Goldie Retriever")).toEqual({ result: "accepted", nameId: id, name: "Golden Retriever", spelling: "Goldie Retriever" });
  });

  it("are an allow with its name or a deny without one, one per spelling, and keep their name from being deleted", async () => {
    const id = await add("Quorra Xanthe");
    await expect(db.prepare("INSERT INTO name_rulings (initials, match_key, ruling) VALUES ('QX', 'quorra', 'allow')").run()).rejects.toThrow(/CHECK/);
    await expect(db.prepare("INSERT INTO name_rulings (initials, match_key, ruling, name_id) VALUES ('QX', 'quorra', 'deny', ?)").bind(id).run()).rejects.toThrow(/CHECK/);
    await expect(db.prepare("INSERT INTO name_rulings (initials, match_key, ruling) VALUES ('QX', 'quorra', 'maybe')").run()).rejects.toThrow(/CHECK/);
    await expect(deny("QX", "Quorra Xanthe")).rejects.toThrow(/CHECK/);
    await allow("QX", "quorra", id);
    await expect(deny("QX", "quorra")).rejects.toThrow(/UNIQUE/);
    await expect(db.prepare("DELETE FROM names WHERE id = ?").bind(id).run()).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("the review queue", () => {
  it("never queues an entry that counted", async () => {
    expect(await check(db, "TS", "Taylor Swift")).toMatchObject({ result: "accepted" });
    expect(await reviews()).toEqual([]);
  });

  it("queues a corrected entry with the name it was corrected to, and an entry that wasn't counted", async () => {
    await check(db, "TS", "Tailor Swift", AT);
    await check(db, "TS", "Tina Sparkle", AT + 1);
    expect(await reviews()).toEqual([
      { kind: "corrected", initials: "TS", text: "tailor swift", corrected_name_id: await idOf("Taylor Swift"), count: 1, first_at: AT, last_at: AT },
      { kind: "not_counted", initials: "TS", text: "tina sparkle", corrected_name_id: null, count: 1, first_at: AT + 1, last_at: AT + 1 },
    ]);
  });

  it("counts the same text, initials and kind on one row, whatever its capitals and spacing", async () => {
    await check(db, "TS", "Tina Sparkle", AT);
    await check(db, "TS", "  tina   SPARKLE ", AT + 5000);
    await check(db, "T", "Tina Sparkle", AT + 6000);
    await recordReport(db, "should_count", { initials: "TS", text: "Tina Sparkle" }, AT + 7000);
    expect(await reviews()).toEqual([
      { kind: "not_counted", initials: "T", text: "tina sparkle", corrected_name_id: null, count: 1, first_at: AT + 6000, last_at: AT + 6000 },
      { kind: "not_counted", initials: "TS", text: "tina sparkle", corrected_name_id: null, count: 2, first_at: AT, last_at: AT + 5000 },
      { kind: "should_count", initials: "TS", text: "tina sparkle", corrected_name_id: null, count: 1, first_at: AT + 7000, last_at: AT + 7000 },
    ]);
  });

  it("writes two rows for a new text (it and its place among the one-offs) and one for a text typed again: D1's free plan limits rows written a day", async () => {
    const { db: counted, trips } = countingDb(db);
    await check(counted, "TS", "Tina Sparkle", AT);
    expect(trips.rowsWritten).toBe(2);
    await check(counted, "TS", "Tina Sparkle", AT + 1);
    expect(trips.rowsWritten).toBe(3);
  });

  it("queues the reveal's reports: an entry that should count, a name that shouldn't", async () => {
    await recordReport(db, "should_count", { initials: "TS", text: "Tina Sparkle" }, AT);
    await recordReport(db, "should_not_count", { initials: "TS", text: "Taylor Swift" }, AT);
    await recordReport(db, "should_not_count", { initials: "TS", text: "Taylor Swift" }, AT + 1);
    expect((await reviews()).map((r) => [r.kind, r.text, r.count])).toEqual([
      ["should_count", "tina sparkle", 1],
      ["should_not_count", "taylor swift", 2],
    ]);
  });

  it("leaves out an entry the owner has ruled on", async () => {
    await deny("TS", "tinasparkle");
    await allow("TS", "tswift", await idOf("Taylor Swift"));
    await check(db, "TS", "Tina Sparkle");
    await recordReport(db, "should_count", { initials: "TS", text: "tina sparkle" }, AT);
    await recordReport(db, "should_not_count", { initials: "TS", text: "T Swift" }, AT);
    expect(await reviews()).toEqual([]);
  });

  it("takes any entry the check takes: letters that grow when lowercased stay within the queue's length", async () => {
    const dotted = "İ".repeat(ENTRY_MAX_LENGTH);
    expect(dotted.toLowerCase().length).toBeGreaterThan(ENTRY_MAX_LENGTH);
    expect(await check(db, "I", dotted)).toEqual(NOT_COUNTED);
    expect(await check(db, "TS", `  ${"T".repeat(ENTRY_MAX_LENGTH)}  `)).toEqual(NOT_COUNTED);
    expect((await reviews()).map((r) => r.text)).toEqual([dotted, "t".repeat(ENTRY_MAX_LENGTH)]);
  });

  it("never fails an entry: a queue that can't be written is logged, and the check stands", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failingQueue = {
      prepare: (query: string) => (query.includes("entry_reviews") ? db.prepare("INSERT INTO no_such_table VALUES (1)") : db.prepare(query)),
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database;
    expect(await check(failingQueue, "TS", "Tailor Swift")).toMatchObject({ result: "corrected", name: "Taylor Swift" });
    expect(await check(failingQueue, "TS", "Tina Sparkle")).toEqual(NOT_COUNTED);
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledWith("Queueing an entry for review failed:", expect.stringContaining("no_such_table"));
    expect(await reviews()).toEqual([]);
  });

  it("has no column that could name a player", async () => {
    const columns = await db.prepare("SELECT name FROM pragma_table_info('entry_reviews')").all<{ name: string }>();
    expect(columns.results.map((c) => c.name)).toEqual(["kind", "initials", "text", "corrected_name_id", "count", "first_at", "last_at"]);
  });
});

describe("famous names you missed", () => {
  const QZ_NAMES = ["Quila Zant", "Quorin Zell", "Quest Zimmer", "Quade Zoller", "Quinby Zuri"];
  /** Five made-up well-known names under initials no real name has, each less famous than the one before. */
  async function addNamesUnderQz() {
    const ids: number[] = [];
    for (const [k, name] of QZ_NAMES.entries()) ids.push(await add(name, WELL_KNOWN - 100 * k));
    return ids;
  }

  it("are the best-known names for the initials, most famous first", async () => {
    await addNamesUnderQz();
    expect((await famousMissed(db, "QZ", [])).map((n) => n.name)).toEqual(QZ_NAMES);
    const [top] = await famousMissed(db, "TS", []);
    const best = await db.prepare("SELECT n.id AS nameId, n.name FROM names n JOIN name_spellings s ON s.name_id = n.id WHERE s.initials = 'TS' ORDER BY n.fame DESC LIMIT 1").first();
    expect(top).toMatchObject(best!);
  });

  it("are never more than a reveal lists", async () => {
    for (let k = 0; k < FAMOUS_MISSED_MAX + 3; k++) await add(`Quil${"a".repeat(k + 1)} Zant`, WELL_KNOWN + k);
    const missed = await famousMissed(db, "QZ", []);
    expect(missed).toHaveLength(FAMOUS_MISSED_MAX);
    expect(missed[0]!.name).toBe(`Quil${"a".repeat(FAMOUS_MISSED_MAX + 3)} Zant`);
  });

  it("are never names that aren't well known, by the owner's bar", async () => {
    await addNamesUnderQz();
    await add("Quilp Zed", OBSCURE);
    await add("Quorn Zest", 99_999);
    expect((await famousMissed(db, "QZ", [])).map((n) => n.name)).toEqual(QZ_NAMES);
    await db.prepare("UPDATE name_settings SET well_known_fame = ?").bind(WELL_KNOWN - 150).run();
    expect((await famousMissed(db, "QZ", [])).map((n) => n.name)).toEqual(QZ_NAMES.slice(0, 2));
  });

  it("leave out the names that were found", async () => {
    const [first, , third] = await addNamesUnderQz();
    expect((await famousMissed(db, "QZ", [first!, third!])).map((n) => n.name)).toEqual(["Quorin Zell", "Quade Zoller", "Quinby Zuri"]);
  });

  it("are spelt as the alternate name that fits the initials when the name itself doesn't", async () => {
    const id = await add("Hippo Augustine", WELL_KNOWN + 50, ["Quintus Zeno"]);
    await addNamesUnderQz();
    expect((await famousMissed(db, "QZ", []))[0]).toEqual({ nameId: id, name: "Hippo Augustine", spelling: "Quintus Zeno" });
  });

  it("are spelt as the first alternate name that fits, when several do", async () => {
    const id = await add("Hippo Augustine", WELL_KNOWN + 50, ["Quintus Zeno", "Quill Zephyr"]);
    expect(await famousMissed(db, "QZ", [])).toEqual([{ nameId: id, name: "Hippo Augustine", spelling: "Quintus Zeno" }]);
  });

  it("are never spelt as an alternate name the owner denied", async () => {
    const id = await add("Hippo Augustine", WELL_KNOWN + 50, ["Quintus Zeno", "Quill Zephyr"]);
    await deny("QZ", "quintuszeno");
    expect(await famousMissed(db, "QZ", [])).toEqual([{ nameId: id, name: "Hippo Augustine", spelling: "Quill Zephyr" }]);
  });

  it("list a name once, whatever alternate names it has under the initials", async () => {
    const id = await add("Quentin Zabar", WELL_KNOWN + 50, ["Quent Zabar", "Q Zabar"]);
    await addNamesUnderQz();
    expect((await famousMissed(db, "QZ", [])).slice(0, 2)).toEqual([
      { nameId: id, name: "Quentin Zabar", spelling: "Quentin Zabar" },
      { nameId: expect.any(Number), name: "Quila Zant", spelling: "Quila Zant" },
    ]);
    expect(await famousMissed(db, "QZ", [])).toHaveLength(QZ_NAMES.length + 1);
  });

  // In the seed, two things are called Tomb Raider (Wikidata 1757876, the better known, and 317620).
  const tombRaiders = async () => (await famousMissed(db, "TR", [])).filter((n) => n.name === "Tomb Raider");

  it("leave out every name spelt like a found one, not only the one it was credited to", async () => {
    const credited = await idOf("Tomb Raider", 355611);
    expect((await famousMissed(db, "TR", [credited])).map((n) => n.name)).not.toContain("Tomb Raider");
    expect((await famousMissed(db, "TR", [await idOf("Tomb Raider", 279099)])).map((n) => n.name)).not.toContain("Tomb Raider");
  });

  it("leave out a name that shares only an alternate spelling with a found one", async () => {
    await addNamesUnderQz();
    const found = await add("Quentin Zabar", WELL_KNOWN + 50, ["Quila Zant"]);
    expect((await famousMissed(db, "QZ", [found])).map((n) => n.name)).toEqual(QZ_NAMES.slice(1));
  });

  it("list names written alike once, as the most famous of them", async () => {
    expect(await tombRaiders()).toEqual([{ nameId: await idOf("Tomb Raider", 355611), name: "Tomb Raider", spelling: "Tomb Raider" }]);
  });

  it("leave out a name the owner denied, unless another of its spellings counts", async () => {
    await addNamesUnderQz();
    const denied = await add("Quartz Zone", WELL_KNOWN + 2000);
    const halfDenied = await add("Quiet Zoo", WELL_KNOWN + 1500, ["Quietest Zoo"]);
    await deny("QZ", "quartzzone");
    await deny("QZ", "quietzoo");
    const missed = (await famousMissed(db, "QZ", [])).map((n) => n.nameId);
    expect(missed[0]).toBe(halfDenied);
    expect(missed).not.toContain(denied);
  });

  it("are none for initials no name has, and take one D1 trip", async () => {
    const { db: counted, trips } = countingDb(db);
    expect(await famousMissed(counted, "QZ", [])).toEqual([]);
    expect(trips.n).toBe(1);
  });
});

describe("pruning the review queue", () => {
  const NOW = AT + 400 * DAY_MS;
  const OLD = NOW - REVIEW_ONE_OFF_DAYS * DAY_MS - 1;
  const KEPT = NOW - REVIEW_ONE_OFF_DAYS * DAY_MS;
  const queued = () => reviews().then((rows) => rows.map((r) => `${r.kind} ${r.text} ${r.count}`));

  it("removes entries typed once and not since the retention period, and keeps the rest", async () => {
    await check(db, "TS", "Typed Once Long Ago", OLD);
    await check(db, "TS", "Tailor Swift", OLD);
    await check(db, "TS", "Typed Once Lately", KEPT);
    await check(db, "TS", "Typed Twice Long Ago", OLD - DAY_MS);
    await check(db, "TS", "Typed Twice Long Ago", OLD);
    expect(await pruneReviewQueue(db, NOW)).toBe(2);
    expect(await queued()).toEqual(["not_counted typed once lately 1", "not_counted typed twice long ago 2"]);
  });

  it("keeps every report, however old and however few: only a ruling settles one", async () => {
    await recordReport(db, "should_count", { initials: "TS", text: "Tina Sparkle" }, OLD);
    await recordReport(db, "should_not_count", { initials: "TS", text: "Taylor Swift" }, OLD);
    expect(await pruneReviewQueue(db, NOW)).toBe(0);
    expect(await queued()).toEqual(["should_count tina sparkle 1", "should_not_count taylor swift 1"]);
  });

  it("removes a bounded number a run, the oldest first, and the rest in later runs", async () => {
    const entries = Array.from({ length: REVIEW_PRUNED_PER_RUN + 5 }, (_, k) => ({ kind: "not_counted", initials: "TS", text: `typed once ${k}`, at: OLD - k }));
    await db
      .prepare("INSERT INTO entry_reviews (kind, initials, text, count, first_at, last_at) SELECT value ->> 'kind', value ->> 'initials', value ->> 'text', 1, value ->> 'at', value ->> 'at' FROM json_each(?)")
      .bind(JSON.stringify(entries))
      .run();
    const { db: counted, trips } = countingDb(db);
    expect(await pruneReviewQueue(counted, NOW)).toBe(REVIEW_PRUNED_PER_RUN);
    expect(trips).toMatchObject({ n: 1, statements: 1 });
    expect(await queued()).toEqual([0, 1, 2, 3, 4].map((k) => `not_counted typed once ${k} 1`));
    expect(await pruneReviewQueue(db, NOW)).toBe(5);
    expect(await pruneReviewQueue(db, NOW)).toBe(0);
  });

  it("finds what to remove by its own index, without reading the entries it keeps", async () => {
    const kept = Array.from({ length: 2000 }, (_, k) => ({ initials: "TS", text: `typed lately ${k}` }));
    await db
      .prepare("INSERT INTO entry_reviews (kind, initials, text, count, first_at, last_at) SELECT 'not_counted', value ->> 'initials', value ->> 'text', 1 + key % 2, ?2, ?2 FROM json_each(?1)")
      .bind(JSON.stringify(kept), KEPT)
      .run();
    await check(db, "TS", "Typed Once Long Ago", OLD);
    const { db: counted, trips } = countingDb(db);
    expect(await pruneReviewQueue(counted, NOW)).toBe(1);
    expect(trips.rowsRead).toBeLessThanOrEqual(10);
    // Writes are what D1's free plan limits: removing an entry costs its row and its place among the one-offs at most.
    expect(trips.rowsWritten).toBeLessThanOrEqual(2);
  });
});

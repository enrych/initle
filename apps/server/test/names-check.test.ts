// Answer checking, famous missed and the review queue (#272), through the names feature's public functions, on
// made-up entities under initials no seeded entity has.
import { ENTRY_MAX_LENGTH, EntryReportKind } from "@initle/core";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { type EntryCheck, checkEntry } from "../src/names/entry-check";
import { forgetGameSettings } from "../src/names/game-settings";
import { type BackgroundWork, TYPO_CANDIDATES_TTL_MS, TYPO_CANDIDATES_WAIT_MS, forgetTypoCandidates, warmTypoCandidates } from "../src/names/typo-candidates";
import { FAMOUS_MISSED_MAX, MISSED_KNOWN, MISSED_MOST_PLAYED_MAX, MISSED_SAMPLED, famousMissed } from "../src/names/famous-missed";
import { dailyGame, soloGame } from "../src/names/entry-receipt";
import { recordReport } from "../src/names/review-queue";
import { addAlias, addEntity, aliasIdOf, countingDb, db, setSetting } from "./helpers";

const NOT_COUNTED: EntryCheck = { result: "not_counted" };
const WELL_KNOWN = 500_000;
const OBSCURE = 5_000;
const GAME = dailyGame(20_000, 1);
/** Where a game under `initials` was played: the Daily GAME unless given. */
const placeAt = (initials: string, game = GAME) => ({ game, initials });

/** What checks left running after they answered, as a request's ExecutionContext holds it. */
const leftRunning: Promise<unknown>[] = [];
const background: BackgroundWork = { waitUntil: (promise) => void leftRunning.push(promise) };
const settled = async () => void (await Promise.all(leftRunning.splice(0)));

const check = (on: D1Database, initials: string, text: string) => checkEntry(on, { initials, text }, background);
/**
 * `db`, its read of the initials' spellings held until the test calls `open`: a load as slow as a test needs.
 * `requested` settles once that read is asked for.
 */
function heldLoad() {
  let open!: () => void;
  let markRequested!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const requested = new Promise<void>((resolve) => (markRequested = resolve));
  const held = (statement: D1PreparedStatement): D1PreparedStatement =>
    ({
      bind: (...values: unknown[]) => held(statement.bind(...values)),
      all: () => (markRequested(), opened.then(() => statement.all())),
      raw: (...args: unknown[]) => (markRequested(), opened.then(() => (statement.raw as (...a: unknown[]) => Promise<unknown>)(...args))),
    }) as unknown as D1PreparedStatement;
  const isSpellingsRead = (query: string) => query.includes("AS matchKey");
  const heldDb = {
    prepare: (query: string) => (isSpellingsRead(query) ? held(db.prepare(query)) : db.prepare(query)),
    batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    withSession: () => heldDb,
  } as unknown as D1Database;
  return { db: heldDb, open, requested };
}

/** The check once this isolate holds the initials' spellings, as after a round's start warmed them. */
async function checkHeld(on: D1Database, initials: string, text: string) {
  warmTypoCandidates(db, initials, background);
  await settled();
  return check(on, initials, text);
}
/** `entityClass`: addEntity's unless given. */
const accepted = async (entityId: number, label: string, alias = label, initials = "", entityClass = "person") => ({
  result: "accepted",
  named: { entityId, alias, entityClass, aliasId: await aliasIdOf(entityId, alias, initials || initialsOf(alias)) },
});
const initialsOf = (text: string) => text.split(/\s+/).map((word) => word[0]!.toUpperCase()).join("");
const corrected = (name: string) => ({ result: "corrected", name });

const reviews = () => db.prepare("SELECT initials, entry, reason, entity_id, occurrences, decision FROM entry_reviews ORDER BY reason, initials, entry, entity_id").all().then((r) => r.results);

// One database for the whole file: each test removes what it added, and what this isolate kept of it.
afterEach(async () => {
  await settled();
  forgetTypoCandidates();
  vi.useRealTimers();
  await db.batch([
    db.prepare("DELETE FROM entry_reviews"),
    db.prepare("DELETE FROM entity_aliases WHERE initials_id IN (SELECT id FROM initials WHERE initials GLOB 'Q*' OR initials GLOB 'X*')"),
    db.prepare("DELETE FROM entities WHERE NOT EXISTS (SELECT 1 FROM entity_aliases a WHERE a.entity_id = entities.id)"),
  ]);
});

describe("an entry that spells an alias", () => {
  it("is accepted however it is spaced, dotted or capitalised, as the entity and the alias it matched", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    const quill = await accepted(id, "Quill Xavier");
    for (const typed of ["Quill Xavier", "quill xavier", "QUILL  XAVIER", "quillxavier", " Quill-Xavier! "]) expect(await check(db, "QX", typed), typed).toEqual(quill);
  });

  it("is accepted by an alternate name, as the entity it names", async () => {
    const id = await addEntity("Hippo Quillon", WELL_KNOWN, ["Quintus Xeno"]);
    expect(await check(db, "QX", "quintus xeno")).toEqual(await accepted(id, "Hippo Quillon", "Quintus Xeno"));
  });

  it("is accepted as the entity with its class", async () => {
    const id = await addEntity("Quiet Xmas", WELL_KNOWN, [], { className: "film" });
    expect(await check(db, "QX", "Quiet Xmas")).toEqual(await accepted(id, "Quiet Xmas", "Quiet Xmas", "", "film"));
  });

  it("is credited to the best-known entity when several have that alias, one added by hand last", async () => {
    await addEntity("Quorra Xan", null);
    await addEntity("Quorra Xan", OBSCURE);
    const famous = await addEntity("Quorra Xan", WELL_KNOWN);
    expect(await check(db, "QX", "Quorra Xan")).toEqual(await accepted(famous, "Quorra Xan"));
  });

  it("counts an alias added by hand", async () => {
    const id = await addEntity("Quentin Xylo", null);
    expect(await check(db, "QX", "Quentin Xylo")).toEqual(await accepted(id, "Quentin Xylo"));
  });

  it("is not counted under other initials", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    expect(await check(db, "QXX", "Quill Xavier")).toEqual(NOT_COUNTED);
    expect(await check(db, "Q", "Quill Xavier")).toEqual(NOT_COUNTED);
  });

  it("is not counted once its alias, or its entity, is deleted", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN, ["Quill Xenon"]);
    await db.prepare("UPDATE entity_aliases SET deleted_at = 1 WHERE id = ?").bind(await aliasIdOf(id, "Quill Xavier", "QX")).run();
    expect(await check(db, "QX", "Quill Xavier")).toEqual(NOT_COUNTED);
    expect(await check(db, "QX", "Quill Xenon")).toMatchObject({ result: "accepted" });
    await db.prepare("UPDATE entities SET deleted_at = 1 WHERE id = ?").bind(id).run();
    expect(await check(db, "QX", "Quill Xenon")).toEqual(NOT_COUNTED);
  });

  it("takes one D1 trip", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    const { db: counted, trips } = countingDb(db);
    await check(counted, "QX", "Quill Xavier");
    expect(trips.n).toBe(1);
  });

  it("is not counted, without reading anything, when it names nothing: blank, too long, no letters, a digit, another script", async () => {
    const { db: counted, trips } = countingDb(db);
    for (const typed of ["", "   ", "Q".repeat(ENTRY_MAX_LENGTH + 1), "?!", "Quill Xavier 2", "Квилл Ксавьер"]) expect(await check(counted, "QX", typed), typed).toEqual(NOT_COUNTED);
    expect(trips.n).toBe(0);
  });
});

describe("the bar an entity's views set for an entry to count (answer_min_views)", () => {
  const BAR = 1_000;
  afterEach(() => setSetting("answer_min_views", 0));

  it("is 0 as seeded: an entity however obscure counts", async () => {
    const id = await addEntity("Quill Xobscure", 300);
    expect(await check(db, "QX", "Quill Xobscure")).toEqual(await accepted(id, "Quill Xobscure"));
  });

  it("raised, counts an entity at it and not one under it", async () => {
    await setSetting("answer_min_views", BAR);
    await addEntity("Quill Xunder", BAR - 1);
    const at = await addEntity("Quill Xat", BAR);
    expect(await check(db, "QX", "Quill Xunder")).toEqual(NOT_COUNTED);
    expect(await check(db, "QX", "Quill Xat")).toEqual(await accepted(at, "Quill Xat"));
  });

  it("raised, credits a spelling two entities share to the one at it", async () => {
    await setSetting("answer_min_views", BAR);
    const over = await addEntity("Quill Xsame", BAR);
    await addEntity("Quill Xsame", BAR - 1);
    expect(await check(db, "QX", "Quill Xsame")).toEqual(await accepted(over, "Quill Xsame"));
  });

  it("raised, still counts an entity added by hand, which has no views", async () => {
    await setSetting("answer_min_views", BAR);
    const id = await addEntity("Quill Xmanual", null);
    expect(await check(db, "QX", "Quill Xmanual")).toEqual(await accepted(id, "Quill Xmanual"));
  });

  it("raised past the well-known bar, offers no correction to an entity under it", async () => {
    await setSetting("typo_suggestions_enabled", true);
    onTestFinished(() => setSetting("typo_suggestions_enabled", false));
    await addEntity("Quill Xavier", WELL_KNOWN);
    await setSetting("answer_min_views", WELL_KNOWN + 1);
    expect(await checkHeld(db, "QX", "Quill Xavyer")).toEqual(NOT_COUNTED);
    await setSetting("answer_min_views", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Quill Xavyer")).toEqual(corrected("Quill Xavier"));
  });
});

describe("a misspelt entry, typo suggestions off", () => {
  it("is not counted, and the initials' aliases are never read: the match and, in a new isolate, the settings", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    forgetGameSettings();
    const { db: counted, trips } = countingDb(db);
    expect(await check(counted, "QX", "Quill Xavyer")).toEqual(NOT_COUNTED);
    expect(trips.n).toBe(2);
    expect(trips.statements).toBe(2);
    expect(trips.rowsRead).toBeLessThan(100);
  });
});

describe("a misspelt entry", () => {
  beforeAll(() => setSetting("typo_suggestions_enabled", true));
  afterAll(() => setSetting("typo_suggestions_enabled", false));

  it("is corrected to the label a slip away: a letter wrong, missing, added or swapped", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    for (const typed of ["Quill Xavyer", "Quil Xavier", "Quilll Xavier", "Qiull Xavier"]) expect(await checkHeld(db, "QX", typed), typed).toEqual(corrected("Quill Xavier"));
  });

  it("is corrected when two letters swapped across the middle of its key", async () => {
    await addEntity("Quilan Xe", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Quialn Xe")).toEqual(corrected("Quilan Xe"));
  });

  it("is accepted when the correction is sent back", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Quill Xavyer")).toEqual(corrected("Quill Xavier"));
    expect(await checkHeld(db, "QX", "Quill Xavier")).toEqual(await accepted(id, "Quill Xavier"));
  });

  it("is corrected two slips away from ten letters on, one below", async () => {
    await addEntity("Quintessa Xavier", WELL_KNOWN);
    await addEntity("Quill Xan", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Quintesa Xavyer")).toEqual(corrected("Quintessa Xavier"));
    expect(await checkHeld(db, "QX", "Quil Xen")).toEqual(NOT_COUNTED);
    expect(await checkHeld(db, "QX", "Quil Xan")).toEqual(corrected("Quill Xan"));
  });

  it("is corrected to the closest spelling, however better known a farther one is", async () => {
    await addEntity("Qarla Xentek", WELL_KNOWN);
    await addEntity("Qarla Xentekos", WELL_KNOWN * 2);
    expect(await checkHeld(db, "QX", "Qarla Xentec")).toEqual(corrected("Qarla Xentek"));
  });

  it("is not corrected when two spellings are as close", async () => {
    await addEntity("Qarla Xentek", WELL_KNOWN);
    await addEntity("Qarlo Xentek", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Qarle Xentek")).toEqual(NOT_COUNTED);
  });

  it("is corrected to a spelling several entities share, as the best known one's label", async () => {
    await addEntity("Qarla Xentek", WELL_KNOWN);
    await addEntity("Qarla-Xentek", WELL_KNOWN * 2);
    expect(await checkHeld(db, "QX", "Qarla Xentec")).toEqual(corrected("Qarla-Xentek"));
  });

  it("is corrected to a spelling's entity with views over one added by hand", async () => {
    await addEntity("Qarla Xentek", null);
    await addEntity("Qarla-Xentek", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Qarla Xentec")).toEqual(corrected("Qarla-Xentek"));
  });

  it("is not corrected when the best-known entity spelt so has the spelling as an alternate name, though a lesser one has it as its label", async () => {
    await addEntity("Hippo Quillon", WELL_KNOWN * 2, ["Qarla Xentek"]);
    await addEntity("Qarla Xentek", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Qarla Xentec")).toEqual(NOT_COUNTED);
  });

  it("is not corrected when an alternate name is as close as a label", async () => {
    await addEntity("Qarla Xentek", WELL_KNOWN * 2);
    await addEntity("Hippo Quillon", WELL_KNOWN, ["Qarlo Xentek"]);
    expect(await checkHeld(db, "QX", "Qarle Xentek")).toEqual(NOT_COUNTED);
  });

  it("is never corrected from the start of a name, nor to or from four letters or fewer", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    await addEntity("Qxyz", WELL_KNOWN);
    for (const typed of ["Quill Xavie", "Quill Xav", "Quil"]) expect(await checkHeld(db, "QX", typed), typed).toEqual(NOT_COUNTED);
    expect(await checkHeld(db, "Q", "Qxyy")).toEqual(NOT_COUNTED);
    expect(await checkHeld(db, "Q", "Qxyza")).toEqual(NOT_COUNTED);
  });

  it("is not corrected to an alternate name: only the label is offered", async () => {
    await addEntity("Hippo Quillon", WELL_KNOWN, ["Quintus Xenon"]);
    expect(await checkHeld(db, "QX", "Quintus Xenom")).toEqual(NOT_COUNTED);
  });

  it("is corrected under the round's initials only, and never to a deleted alias", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    expect(await checkHeld(db, "QXA", "Quill Xavyer")).toEqual(NOT_COUNTED);
    await db.prepare("UPDATE entity_aliases SET deleted_at = 1 WHERE id = ?").bind(await aliasIdOf(id, "Quill Xavier", "QX")).run();
    expect(await checkHeld(db, "QX", "Quill Xavyer")).toEqual(NOT_COUNTED);
  });

  it("waits for the initials' spellings while they load, up to a bound: a load done in time gives the correction", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const load = heldLoad();
    const answering = check(load.db, "QX", "Quill Xavyer");
    await load.requested;
    await vi.advanceTimersByTimeAsync(TYPO_CANDIDATES_WAIT_MS - 1);
    load.open();
    expect(await answering).toEqual(corrected("Quill Xavier"));
  });

  it("answers without a correction once the load runs past the bound, and the load runs on for the next miss", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const load = heldLoad();
    const answering = check(load.db, "QX", "Quill Xavyer");
    await load.requested;
    await vi.advanceTimersByTimeAsync(TYPO_CANDIDATES_WAIT_MS);
    expect(await answering).toEqual(NOT_COUNTED);
    load.open();
    await settled();
    const next = countingDb(db);
    expect(await check(next.db, "QX", "Quil Xavier")).toEqual(corrected("Quill Xavier"));
    expect(next.trips.n).toBe(1);
    expect(next.trips.rowsRead).toBeLessThan(20);
  });

  it("takes three D1 trips on the initials' first miss in a new isolate (the match, the settings, their aliases), then one: the match", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    forgetGameSettings();
    const first = countingDb(db);
    expect(await check(first.db, "QX", "Quill Xavyer")).toEqual(corrected("Quill Xavier"));
    expect(first.trips.n).toBe(3);
    const next = countingDb(db);
    expect(await check(next.db, "QX", "Quil Xavier")).toEqual(corrected("Quill Xavier"));
    expect(next.trips.n).toBe(1);
    expect(next.trips.rowsRead).toBeLessThan(20);
  });

  it("reads the settings and the initials' aliases once for misses that arrive together", async () => {
    await addEntity("Quill Xavier", WELL_KNOWN);
    forgetGameSettings();
    const { db: counted, trips } = countingDb(db);
    const answers = await Promise.all([check(counted, "QX", "Quill Xavyer"), check(counted, "QX", "Quil Xavier")]);
    expect(answers).toEqual([corrected("Quill Xavier"), corrected("Quill Xavier")]);
    expect(trips.n).toBe(4);
  });

  it("is never corrected to the spelling of an entity that isn't well known, nor of one added by hand", async () => {
    await addEntity("Quill Xavier", OBSCURE);
    await addEntity("Quinn Xanadu", null);
    await addEntity("Quentin Xylophone", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Quill Xavyer")).toEqual(NOT_COUNTED);
    expect(await check(db, "QX", "Quinn Xanadou")).toEqual(NOT_COUNTED);
    expect(await check(db, "QX", "Quentin Xylofone")).toEqual(corrected("Quentin Xylophone"));
  });

  it("keeps the initials' aliases for a while: a change to them is offered once that is up", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    expect(await checkHeld(db, "QX", "Quill Xavyer")).toEqual(corrected("Quill Xavier"));
    await db.prepare("UPDATE entity_aliases SET deleted_at = 1 WHERE id = ?").bind(await aliasIdOf(id, "Quill Xavier", "QX")).run();
    await addEntity("Quintus Xeno", WELL_KNOWN);
    vi.setSystemTime(Date.now() + TYPO_CANDIDATES_TTL_MS - 1);
    expect(await check(db, "QX", "Quintus Xemo")).toEqual(NOT_COUNTED);
    vi.setSystemTime(Date.now() + 1);
    expect(await check(db, "QX", "Quintus Xemo")).toEqual(corrected("Quintus Xeno"));
    expect(await check(db, "QX", "Quill Xavyer")).toEqual(NOT_COUNTED);
  });

  it("is looked up only from 5 to 40 letters", async () => {
    await addEntity(`Q${"a".repeat(39)}`, WELL_KNOWN);
    expect(await checkHeld(db, "Q", `Q${"a".repeat(38)}e`)).toMatchObject({ result: "corrected" });
    const { db: counted, trips } = countingDb(db);
    expect(await check(counted, "Q", "Qaae")).toEqual(NOT_COUNTED);
    expect(await check(counted, "Q", `Q${"a".repeat(40)}`)).toEqual(NOT_COUNTED);
    expect(trips.n).toBe(2);
  });
});

describe("famous ones you missed", () => {
  const QX_LABELS = ["Quila Xant", "Quorin Xell", "Quest Ximmer", "Quade Xoller", "Quinby Xuri"];
  /** Five made-up well-known entities under QX, each less viewed than the one before. */
  async function addEntitiesUnderQx() {
    const ids: number[] = [];
    for (const [k, label] of QX_LABELS.entries()) ids.push(await addEntity(label, WELL_KNOWN - 100 * k));
    return ids;
  }
  const aliasesMissed = async (initials: string, found: number[] = []) => (await famousMissed(db, placeAt(initials), found)).map((entity) => entity.alias);

  it("are the most viewed entities for the initials, each with the alias that fits", async () => {
    const ids = await addEntitiesUnderQx();
    expect(await famousMissed(db, placeAt("QX"), [])).toEqual(QX_LABELS.map((label, k) => ({ entityId: ids[k], alias: label, entityClass: "person" })));
  });

  it("are never more than a reveal lists", async () => {
    for (let k = 0; k < FAMOUS_MISSED_MAX + 3; k++) await addEntity(`Quil${"a".repeat(k + 1)} Xant`, WELL_KNOWN + k);
    const missed = await aliasesMissed("QX");
    expect(missed).toHaveLength(FAMOUS_MISSED_MAX);
    expect(missed[0]).toBe(`Quil${"a".repeat(FAMOUS_MISSED_MAX + 3)} Xant`);
  });

  it("never list an entity added by hand or deleted, nor one only a deleted alias fits", async () => {
    await addEntitiesUnderQx();
    await addEntity("Quaint Xebec", null);
    const deleted = await addEntity("Quartz Xone", WELL_KNOWN * 2);
    const aliasDeleted = await addEntity("Quiet Xoo", WELL_KNOWN * 2);
    await db.prepare("UPDATE entities SET deleted_at = 1 WHERE id = ?").bind(deleted).run();
    await db.prepare("UPDATE entity_aliases SET deleted_at = 1 WHERE entity_id = ?").bind(aliasDeleted).run();
    expect(await aliasesMissed("QX")).toEqual(QX_LABELS);
  });

  it("leave out the entities found, and any entity spelt like an alias of one found", async () => {
    const [first, , third] = await addEntitiesUnderQx();
    const namesake = await addEntity("Quila Xant", WELL_KNOWN * 2);
    expect(await aliasesMissed("QX", [first!, third!])).toEqual(["Quorin Xell", "Quade Xoller", "Quinby Xuri"]);
    expect(await aliasesMissed("QX", [namesake])).toEqual(QX_LABELS.slice(1));
  });

  it("are shown by a run of the label's words when the label doesn't fit", async () => {
    const quixell = await addEntity("Quinn Quixell", WELL_KNOWN + 50, ["Quixie", "Quixell"]);
    expect(await famousMissed(db, placeAt("Q"), [])).toEqual([{ entityId: quixell, alias: "Quixell", entityClass: "person" }]);
  });

  it("skip an entity only a nickname or an acronym fits, the next well-known one taking its place", async () => {
    const ids = await addEntitiesUnderQx();
    await addEntity("Hippo Augustine", WELL_KNOWN * 2, ["Quintus Xeno"]);
    await addEntity("Quark Xenon Quest", WELL_KNOWN * 2, ["Q.X."]);
    const extra = await addEntity("Quell Xamber", WELL_KNOWN - 1_000);
    expect(await famousMissed(db, placeAt("QX"), [])).toEqual([...QX_LABELS.map((label, k) => ({ entityId: ids[k], alias: label, entityClass: "person" })), { entityId: extra, alias: "Quell Xamber", entityClass: "person" }]);
  });

  it("list an entity once, whatever aliases it has under the initials, by its label when that fits", async () => {
    const id = await addEntity("Quentin Xabar", WELL_KNOWN + 50, ["Quent Xabar", "Q Xabar"]);
    expect(await famousMissed(db, placeAt("QX"), [])).toEqual([{ entityId: id, alias: "Quentin Xabar", entityClass: "person" }]);
  });

  it("are found as well when more than the walked best-known entities are better known than the initials' own", async () => {
    await addEntitiesUnderQx();
    const classId = (await db.prepare("SELECT class_id FROM entities LIMIT 1").first<{ class_id: number }>())!.class_id;
    const betterKnown = Array.from({ length: 2_100 }, (_, k) => ({ wikidataId: 900_000_000 + k, label: `Better known ${k}` }));
    await db
      .prepare("INSERT INTO entities (source, wikidata_id, label, class_id, wikipedia_views) SELECT 'wikidata', value ->> 'wikidataId', value ->> 'label', ?, ? FROM json_each(?)")
      .bind(classId, WELL_KNOWN * 10, JSON.stringify(betterKnown))
      .run();
    expect(await aliasesMissed("QX")).toEqual(QX_LABELS);
  });

  describe("beside the best known, other well-known ones at random", () => {
    /** Well-known entities under QX, each less viewed than the one before, past what a reveal lists; and obscure ones. */
    async function addManyUnderQx() {
      const wellKnown: number[] = [];
      for (let k = 0; k < 20; k++) wellKnown.push(await addEntity(`Quil${"a".repeat(k + 1)} Xant`, WELL_KNOWN - 100 * k));
      for (let k = 0; k < 5; k++) await addEntity(`Quor${"o".repeat(k + 1)} Xell`, OBSCURE);
      return wellKnown;
    }
    const missedIds = async (found: number[], game = GAME) => (await famousMissed(db, placeAt("QX", game), found)).map((entity) => entity.entityId);

    it("list the best known first, always, then others well known and not found, at random", async () => {
      const wellKnown = await addManyUnderQx();
      const found = [wellKnown[1]!, wellKnown[8]!, wellKnown[12]!];
      const notFound = wellKnown.filter((id) => !found.includes(id));
      for (const game of [GAME, dailyGame(20_000, 2), soloGame("a")]) {
        const missed = await missedIds(found, game);
        expect(missed).toHaveLength(FAMOUS_MISSED_MAX);
        expect(missed.slice(0, MISSED_KNOWN)).toEqual(notFound.slice(0, MISSED_KNOWN));
        const sampled = missed.slice(MISSED_KNOWN);
        expect(sampled).toHaveLength(MISSED_SAMPLED);
        for (const id of sampled) expect(notFound.slice(MISSED_KNOWN)).toContain(id);
      }
    });

    it("are drawn per game: another player's Daily or another Solo game shows others, a game read again the same", async () => {
      await addManyUnderQx();
      const sampledIn = async (game = GAME) => [...(await missedIds([], game)).slice(MISSED_KNOWN)].sort();
      expect(await sampledIn()).toEqual(await sampledIn());
      const draws = new Set<string>();
      for (const game of [GAME, dailyGame(20_000, 2), dailyGame(20_001, 1), soloGame("a"), soloGame("b")]) draws.add(JSON.stringify(await sampledIn(game)));
      expect(draws.size).toBeGreaterThanOrEqual(4);
    });

    it("are fewer when fewer are well known, and never an obscure one", async () => {
      const wellKnown: number[] = [];
      for (let k = 0; k < MISSED_KNOWN + 2; k++) wellKnown.push(await addEntity(`Quil${"a".repeat(k + 1)} Xant`, WELL_KNOWN - 100 * k));
      for (let k = 0; k < 5; k++) await addEntity(`Quor${"o".repeat(k + 1)} Xell`, OBSCURE);
      const missed = await missedIds([]);
      expect(missed.slice(0, MISSED_KNOWN)).toEqual(wellKnown.slice(0, MISSED_KNOWN));
      expect([...missed.slice(MISSED_KNOWN)].sort()).toEqual([...wellKnown.slice(MISSED_KNOWN)].sort());
    });
  });

  describe("first the ones players find most, then the best known, then the drawn", () => {
    /** Well-known entities under QX, each less viewed than the one before, past what a reveal lists. */
    async function addManyUnderQx() {
      const wellKnown: number[] = [];
      for (let k = 0; k < 20; k++) wellKnown.push(await addEntity(`Quil${"a".repeat(k + 1)} Xant`, WELL_KNOWN - 100 * k));
      return wellKnown;
    }
    /** Sets how many games found `entityId` by its alias `alias` under `initials`. */
    async function setPlayCount(entityId: number, alias: string, initials: string, playCount: number) {
      await db.prepare("UPDATE entity_aliases SET play_count = ? WHERE id = ?").bind(playCount, await aliasIdOf(entityId, alias, initials)).run();
    }
    const missedIds = async (found: number[] = []) => (await famousMissed(db, placeAt("QX"), found)).map((entity) => entity.entityId);

    it("list the best known then the drawn when players found none", async () => {
      const wellKnown = await addManyUnderQx();
      const missed = await missedIds();
      expect(missed.slice(0, MISSED_KNOWN)).toEqual(wellKnown.slice(0, MISSED_KNOWN));
      expect(missed.slice(MISSED_KNOWN)).toHaveLength(MISSED_SAMPLED);
    });

    it("list the most played first, most first, then the best known to fill, then the drawn", async () => {
      const wellKnown = await addManyUnderQx();
      const played = wellKnown.slice(10, 10 + MISSED_MOST_PLAYED_MAX + 2);
      for (const [k, id] of played.entries()) await setPlayCount(id, `Quil${"a".repeat(11 + k)} Xant`, "QX", 100 - k);
      const missed = await missedIds();
      expect(missed).toHaveLength(FAMOUS_MISSED_MAX);
      expect(missed.slice(0, MISSED_MOST_PLAYED_MAX)).toEqual(played.slice(0, MISSED_MOST_PLAYED_MAX));
      expect(missed.slice(MISSED_MOST_PLAYED_MAX, MISSED_KNOWN)).toEqual(wellKnown.slice(0, MISSED_KNOWN - MISSED_MOST_PLAYED_MAX));
      const drawn = missed.slice(MISSED_KNOWN);
      expect(drawn).toHaveLength(MISSED_SAMPLED);
      for (const id of drawn) expect(missed.slice(0, MISSED_KNOWN)).not.toContain(id);
    });

    it("fill with the best known when fewer were played, leaving out the played ones found", async () => {
      const wellKnown = await addManyUnderQx();
      await setPlayCount(wellKnown[15]!, `Quil${"a".repeat(16)} Xant`, "QX", 3);
      await setPlayCount(wellKnown[12]!, `Quil${"a".repeat(13)} Xant`, "QX", 9);
      expect((await missedIds()).slice(0, MISSED_KNOWN)).toEqual([wellKnown[12], wellKnown[15], ...wellKnown.slice(0, MISSED_KNOWN - 2)]);
      expect((await missedIds([wellKnown[12]!])).slice(0, MISSED_KNOWN)).toEqual([wellKnown[15], ...wellKnown.slice(0, MISSED_KNOWN - 1)]);
    });

    it("rank by the plays of the entity's aliases under the initials, summed, and none elsewhere", async () => {
      const lessViewed = await addEntity("Quorin Xell", OBSCURE, ["Quorry Xell"]);
      const moreViewed = await addEntity("Quest Ximmer", WELL_KNOWN, ["Questa Xim"]);
      await setPlayCount(lessViewed, "Quorin Xell", "QX", 2);
      await setPlayCount(lessViewed, "Quorry Xell", "QX", 2);
      await setPlayCount(moreViewed, "Quest Ximmer", "QX", 3);
      await setPlayCount(moreViewed, "Questa Xim", "QX", 0);
      await addAlias(moreViewed, "Ximmer", "X");
      await setPlayCount(moreViewed, "Ximmer", "X", 50);
      expect(await missedIds()).toEqual([lessViewed, moreViewed]);
    });
  });

  it("are none for initials nothing has, and take one D1 trip", async () => {
    const { db: counted, trips } = countingDb(db);
    expect(await famousMissed(counted, placeAt("XQXQ"), [])).toEqual([]);
    expect(trips.n).toBe(1);
  });
});

describe("the review queue", () => {
  const shouldCount = (text: string, initials = "QX") => ({ game: GAME, initials, text, kind: EntryReportKind.SHOULD_COUNT });
  const shouldNotCount = (text: string, entityId: number, initials = "QX") => ({ game: GAME, initials, text, kind: EntryReportKind.SHOULD_NOT_COUNT, entityId });

  it("records a report of an entry that should count, and one of an entity that shouldn't, undecided", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    await recordReport(db, shouldCount("Quinn Xu"));
    await recordReport(db, shouldNotCount("Quill Xavier", id));
    expect(await reviews()).toEqual([
      { initials: "QX", entry: "quinn xu", reason: "should_count", entity_id: null, occurrences: 1, decision: null },
      { initials: "QX", entry: "quill xavier", reason: "should_not_count", entity_id: id, occurrences: 1, decision: null },
    ]);
  });

  it("counts the same report on one row, whatever its capitals and spacing", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    await recordReport(db, shouldCount("Quinn Xu"));
    await recordReport(db, shouldCount("  quinn   XU "));
    await recordReport(db, shouldCount("Quinn Xu", "QXU"));
    await recordReport(db, shouldNotCount("Quill Xavier", id));
    await recordReport(db, shouldNotCount("quill xavier", id));
    expect((await reviews()).map((r) => [r.initials, r.entry, r.reason, r.occurrences])).toEqual([
      ["QX", "quinn xu", "should_count", 2],
      ["QXU", "quinn xu", "should_count", 1],
      ["QX", "quill xavier", "should_not_count", 2],
    ]);
  });

  it("keeps a report of the same text against another entity apart", async () => {
    const first = await addEntity("Quill Xavier", WELL_KNOWN);
    const second = await addEntity("Quill Xavier", OBSCURE);
    await recordReport(db, shouldNotCount("Quill Xavier", first));
    await recordReport(db, shouldNotCount("Quill Xavier", second));
    expect((await reviews()).map((r) => r.entity_id)).toEqual([first, second]);
  });

  it("takes any entry the check takes: letters that grow when lowercased stay within the queue's length", async () => {
    const dotted = "İ".repeat(ENTRY_MAX_LENGTH);
    expect(dotted.toLowerCase().length).toBeGreaterThan(ENTRY_MAX_LENGTH);
    await recordReport(db, shouldCount(dotted, "I"));
    expect((await reviews()).map((r) => r.entry)).toEqual([dotted]);
  });

  it("has no column that could name a player", async () => {
    const columns = await db.prepare("SELECT name FROM pragma_table_info('entry_reviews')").all<{ name: string }>();
    expect(columns.results.map((c) => c.name)).toEqual(["id", "initials", "entry", "reason", "entity_id", "occurrences", "decision", "reviewed_at", "decision_note"]);
  });

  it("refuses a should_count with an entity, or a should_not_count without one", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    const insert = (reason: string, entityId: number | null) =>
      db.prepare("INSERT INTO entry_reviews (initials, entry, reason, entity_id, occurrences) VALUES ('QX', 'x', ?, ?, 1)").bind(reason, entityId).run();
    await expect(insert("should_count", id)).rejects.toThrow(/CHECK/);
    await expect(insert("should_not_count", null)).rejects.toThrow(/CHECK/);
  });
});

describe("aliases added by hand", () => {
  it("count like any other, for the entity the owner picked", async () => {
    const id = await addEntity("Quill Xavier", WELL_KNOWN);
    expect(await check(db, "QX", "Q Xav")).toEqual(NOT_COUNTED);
    await addAlias(id, "Q Xav", "QX", "manual");
    expect(await check(db, "QX", "Q. Xav")).toEqual(await accepted(id, "Quill Xavier", "Q Xav", "QX"));
  });
});

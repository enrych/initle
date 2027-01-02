// The hint a player with nothing counted is shown a while into a round (#351): the entity classes most common among the
// round's best answers (most found by players, then most viewed), never a name, shown after a delay the owner sets.
import { MINUTE_MS, SECOND_MS, phaseClock } from "@initle/core";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import worker from "../src/index";
import { STUCK_HINT_BEST_ANSWERS, forgetStuckHints, loadStuckHint, loadStuckHintShownWithMsLeft } from "../src/names/stuck-hint";
import { addEntity, countingDb, db, failingDb, orm, setSetting } from "./helpers";

const INITIALS = "XH";
const ROUND_MS = MINUTE_MS;
const REAL_TIME = phaseClock(1);
/** Under XH, most viewed first, by class. Films outnumber people among the best 10, songs only past them. */
const FILMS = ["Xanadu Heights", "Xenon Hearts", "Xeric Highway", "Xylo Harbour"];
const PEOPLE = ["Xavier Hollis", "Xena Holt", "Xander Hume"];
const BRANDS = ["Xerox Home", "Xbox Hub"];
const BUILDINGS = ["Xian Hall"];
const SONGS = ["Xmas Hymn", "Xtra Hot", "Xcess Heat", "Xplode Hard", "Xpert Hands"];
/** The answers under XH, by their class's name. */
const ANSWERS_BY_CLASS = { film: FILMS, person: PEOPLE, brand: BRANDS, building: BUILDINGS, song: SONGS };
/** The import's class for an entity that fits none of ours, most viewed of all. */
const OTHER = "Xtreme Hobby";
const entityIds: Record<string, number> = {};

const hint = () => loadStuckHint(orm, INITIALS);
const shownWithMsLeft = () => loadStuckHintShownWithMsLeft(orm, ROUND_MS, REAL_TIME);
const setPlayCount = (label: string, playCount: number) => db.prepare("UPDATE entity_aliases SET play_count = ? WHERE entity_id = ?").bind(playCount, entityIds[label]).run();

let requests = 0;

/** GET /api/stuck-hints/:initials, each from its own IP, on `on`. */
async function askForHint(initials: string, on: D1Database = db) {
  const ctx = createExecutionContext();
  const headers = { "cf-connecting-ip": `10.195.${++requests >> 8}.${requests & 255}` };
  const res = await worker.fetch(new Request(`https://initle.test/api/stuck-hints/${initials}`, { headers }), { ...env, DB: on } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as unknown };
}

beforeAll(async () => {
  let views = 1_000_000;
  entityIds[OTHER] = await addEntity(OTHER, views, [], { className: "other" });
  for (const [className, labels] of Object.entries(ANSWERS_BY_CLASS)) for (const label of labels) entityIds[label] = await addEntity(label, (views -= 1000), [], { className });
});

afterEach(async () => {
  await db.prepare("UPDATE entity_aliases SET play_count = 0 WHERE play_count > 0").run();
  forgetStuckHints();
});

describe("a stuck hint's classes", () => {
  it("are the commonest among the best answers, most viewed first while nobody has found any: commonest first, at most 3", async () => {
    expect(STUCK_HINT_BEST_ANSWERS).toBe(10);
    expect((await hint()).entityClasses).toEqual(["film", "person", "brand"]);
  });

  it("rank the answers players find most before the most viewed: found songs become the best answers", async () => {
    for (const [k, label] of SONGS.entries()) await setPlayCount(label, 10 - k);
    expect((await hint()).entityClasses).toEqual(["song", "film", "person"]);
  });

  it("never name the import's catch-all class, however well known its answers", async () => {
    await setPlayCount(OTHER, 100);
    expect((await hint()).entityClasses).not.toContain("other");
  });

  it("count only answers an entry may name: none under answer_min_views", async () => {
    await setSetting("answer_min_views", 1_000_000 - 4 * 1000);
    onTestFinished(() => setSetting("answer_min_views", 0));
    expect((await hint()).entityClasses).toEqual(["film"]);
  });

  it("never give an answer away: a hint is class names, and names no answer", async () => {
    const shown = await hint();
    expect(Object.keys(shown)).toEqual(["entityClasses"]);
    for (const entityClass of shown.entityClasses) expect(Object.keys(ANSWERS_BY_CLASS)).toContain(entityClass);
    for (const label of Object.keys(entityIds)) expect(JSON.stringify(shown)).not.toContain(label);
  });
});

describe("a stuck hint's time", () => {
  it("is the delay setting into the round, 30 s to start with: shown with the rest of the round left", async () => {
    expect(await shownWithMsLeft()).toBe(ROUND_MS - 30 * SECOND_MS);
  });

  it("follows the setting, live", async () => {
    await setSetting("stuck_hint_delay_seconds", 45);
    onTestFinished(() => setSetting("stuck_hint_delay_seconds", 30));
    expect(await shownWithMsLeft()).toBe(ROUND_MS - 45 * SECOND_MS);
  });

  it("runs on the game's clock, as fast as its round under the test time scale", async () => {
    const fast = phaseClock(5);
    expect(await loadStuckHintShownWithMsLeft(orm, fast.length(ROUND_MS), fast)).toBe((ROUND_MS - 30 * SECOND_MS) / 5);
  });
});

describe("asking for a stuck hint, once the player is stuck (#359)", () => {
  it("answers the initials' classes, read once per isolate", async () => {
    expect(await askForHint(INITIALS)).toEqual({ status: 200, body: { entityClasses: ["film", "person", "brand"] } });
    const { db: counted, trips } = countingDb(db);
    expect(await askForHint(INITIALS, counted)).toEqual({ status: 200, body: { entityClasses: ["film", "person", "brand"] } });
    expect(trips.n).toBe(0);
  });

  it("takes only initials a game can draw: one to three capital letters", async () => {
    for (const initials of ["xh", "XHQZ", "X1", "X-H", ""]) expect((await askForHint(initials)).status, initials).toBe(404);
  });

  it("fails alone when the read fails, logged, and keeps nothing: the page shows no hint", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    const { db: failing } = failingDb(db, /WITH under AS/);
    expect((await askForHint(INITIALS, failing)).status).toBe(500);
    expect(logged).toHaveBeenCalled();
    expect(await askForHint(INITIALS)).toEqual({ status: 200, body: { entityClasses: ["film", "person", "brand"] } });
  });
});

// The Daily (#192, #272), through its endpoints: one attempt per player per date on the same initials for everyone, a
// clock the server keeps (entries count by when it received them), each entity once, a streak that counts a date from
// the game's start, and a score that is the entities named.
import { type DailyResult, type DailyToday, HOUR_MS, dateDay, dayDate, signJson, weekdayOf } from "@initle/core";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { forgetBoards } from "../src/daily/boards";
import { startDailyGame } from "../src/daily/daily";
import { forgetStuckHints } from "../src/names/stuck-hint";
import { forgetTypoCandidates } from "../src/names/typo-candidates";
import { BUDGETS } from "../src/platform/rate-limits";
import { validZone } from "../src/platform/time-zones";
import worker from "../src/index";
import { addDailyGame, addEntity, aliasIdOf, count, countingDb, db, makePlayer, newToken, playCountOf, setDaily, setSetting, tokenOf } from "./helpers";

const SECRET = "test-daily-secret";
const dailyEnv = { ...env, PROGRESS_SECRET: SECRET } as Env;
/** 10:00 UTC: the same date from UTC-10 to UTC+13. */
const START = Date.parse("2027-03-10T10:00:00.000Z");
const TODAY = dateDay("2027-03-10");
const INITIALS = "BB";
/** Under BB, most viewed first: the reveal lists at most 10 missed. */
const NAMES = ["Breaking Bad", "Bad Bunny", "Bugs Bunny", "Big Ben", "Boba Brown", "Bjorn Borg", "Brigitte Bardot", "Bilbo Baggins", "Bruce Banner", "Big Brother", "Blue Bell", "Baby Boom"];
/** Other names some of NAMES go by, as the names data keeps them. */
const ALTERNATE_NAMES: Record<string, string[]> = { "Bruce Banner": ["Bob Banner"] };
/** The entity class of each of NAMES that isn't a person. */
const CLASSES: Record<string, string> = { "Breaking Bad": "tv series", "Bugs Bunny": "character", "Big Ben": "building", "Bilbo Baggins": "character" };
const classOf = (label: string) => CLASSES[label] ?? "person";
const SECOND = 1_000;

const entityIds: Record<string, number> = {};
let requests = 0;

type Call = { token: string; zone?: string; env?: Env };

/** A request as `token`'s player, from its own IP (so no test spends another's rate limit), in `zone` when given. */
async function call(method: "GET" | "POST", path: string, { token, zone, env: callEnv }: Call, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-initle-token": token, "cf-connecting-ip": `10.192.${++requests >> 8}.${requests & 255}` };
  if (zone) headers["x-time-zone"] = zone;
  const ctx = createExecutionContext();
  const init = { method, headers, body: body === undefined ? undefined : JSON.stringify(body) };
  const res = await worker.fetch(new Request(`https://initle.test${path}`, init), callEnv ?? dailyEnv, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as any };
}

const today = (as: Call) => call("GET", "/api/daily", as);
const start = (as: Call) => call("POST", "/api/daily/games", as);
const enter = (as: Call, text: string, day = TODAY) => call("POST", "/api/daily/entries", as, { day, text });
const report = (as: Call, receipt: string, day = TODAY) => call("POST", "/api/daily/reports", as, { day, receipt });
const gameOf = (as: Call, day = TODAY) => call("GET", `/api/daily/games/${day}`, as);

async function started(as: Call): Promise<Extract<DailyToday, { status: "playing" }>> {
  const res = await start(as);
  expect(res.body.status, JSON.stringify(res.body)).toBe("playing");
  return res.body;
}

/** The result of the player's game of today, once its clock has run out. */
async function ended(as: Call): Promise<DailyResult> {
  const res = await today(as);
  expect(res.body.status, JSON.stringify(res.body)).toBe("ended");
  return res.body.result;
}

/** An easy Daily's length, as the migration seeds daily_easy_seconds: every Daily here is easy unless a test makes its day hard. */
const EASY_SECONDS = 90;
const HARD_SECONDS = 120;
const endsAt = (startedAt: number, seconds = EASY_SECONDS) => startedAt + seconds * SECOND;
/**
 * A game's stuck hint, with nothing found yet: the commonest classes of the 10 most viewed of NAMES (6 people, 2
 * characters, then the tv series, a better answer than the building), shown 30 s in (the migration's delay).
 */
const STUCK_HINT = { entityClasses: ["person", "character", "tv series"], shownWithMsLeft: (EASY_SECONDS - 30) * SECOND };
const named = (label: string) => ({ entityId: entityIds[label], alias: label, entityClass: classOf(label) });
const found = (...labels: string[]) => labels.map((label) => ({ ...named(label), receipt: expect.any(String) }));
const gameRow = async (id: number, date = dayDate(TODAY)) => db.prepare("SELECT started_at FROM daily_games WHERE player_id = ? AND daily_date = ?").bind(id, date).first();
const answersOf = (id: number) => count("daily_answers", "player_id = ?", id);
const meOf = async (as: Call) => (await call("GET", "/api/me", as)).body;

/** Days of their own, far from the other tests' days: a Daily of BB no other player has an answer in yet. */
let lastDay = TODAY + 100;

/** Moves the clock to 10:00 UTC of a new date whose Daily is BB, and answers that time. */
async function freshDaily() {
  lastDay += 1;
  await setDaily(dayDate(lastDay), INITIALS);
  vi.setSystemTime(Date.parse(`${dayDate(lastDay)}T10:00:00Z`));
  return Date.now();
}

async function newPlayer(name = "Daily player") {
  const { player, token } = await makePlayer(name);
  return { player, as: { token } };
}

beforeAll(async () => {
  for (const [rank, label] of NAMES.entries()) entityIds[label] = await addEntity(label, (NAMES.length - rank) * 1000, ALTERNATE_NAMES[label], { className: classOf(label) });
  // BB is the one playable initials, and today's Daily; the days around it have their own, with nothing to name.
  await setSetting("well_known_min_views", 1);
  await setSetting("level_easy_min_well_known", 10);
  await setDaily(dayDate(TODAY), INITIALS);
  for (const [k, day] of [TODAY - 3, TODAY - 2, TODAY - 1, TODAY + 1, TODAY + 2].entries()) await setDaily(dayDate(day), `QQ${"ABCDE"[k]}`);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(async () => {
  vi.useRealTimers();
  await db.prepare("DELETE FROM entry_reviews").run();
  // The tests share the names: each reveal ranks by what players found in that test alone.
  await db.prepare("UPDATE entity_aliases SET play_count = 0 WHERE play_count > 0").run();
  forgetStuckHints();
});

describe("before a game", () => {
  it("says the Daily isn't ready, and starts nothing, on a new date while no initials are playable", async () => {
    const { player, as } = await newPlayer();
    await setSetting("level_easy_min_well_known", NAMES.length + 1);
    onTestFinished(() => setSetting("level_easy_min_well_known", 10));
    vi.setSystemTime(Date.parse("2027-04-20T10:00:00Z"));
    const notReady = { status: 200, body: { status: "not_ready", day: dateDay("2027-04-20") } };
    expect(await today(as)).toEqual(notReady);
    expect(await start(as)).toEqual(notReady);
    expect(await count("daily_games", "player_id = ?", player.id)).toBe(0);
  });

  it("deals initials that were a Daily before on a new date, once every playable initials have been", async () => {
    const { as } = await newPlayer();
    vi.setSystemTime(Date.parse("2027-04-21T10:00:00Z"));
    expect(await start(as)).toMatchObject({ status: 200, body: { status: "playing", game: { day: dateDay("2027-04-21"), initials: INITIALS } } });
  });

  it("shows today's Daily as not started, without its initials", async () => {
    const { as } = await newPlayer();
    expect(await today(as)).toEqual({ status: 200, body: { status: "not_started", day: TODAY, seconds: EASY_SECONDS } });
  });

  it("needs a player token", async () => {
    const res = await worker.fetch(new Request("https://initle.test/api/daily/games", { method: "POST" }), dailyEnv, createExecutionContext());
    expect(res.status).toBe(401);
  });

  it("fails closed, starting nothing, when the Worker has no secret to sign receipts with", async () => {
    const { player, as } = await newPlayer();
    expect(await start({ ...as, env })).toEqual({ status: 503, body: { error: "The Daily is unavailable right now. Try again soon." } });
    expect(await count("daily_games", "player_id = ?", player.id)).toBe(0);
  });
});

describe("starting", () => {
  it("serves the day's initials to everyone, with 90 s on the server's clock from now", async () => {
    for (const name of ["Ana", "Bo"]) {
      const { as } = await newPlayer(name);
      expect(await start(as)).toEqual({
        status: 200,
        body: { status: "playing", game: { day: TODAY, initials: INITIALS, startedAt: START, endsAt: endsAt(START), found: [], stuckHint: STUCK_HINT }, serverNow: START },
      });
    }
  });

  it("starts the clock once the Daily is read, as Solo's starts once its initials are drawn: the server's reads aren't the player's time", async () => {
    const { player } = await makePlayer();
    const readingTakes2s = {
      prepare: (query: string) => {
        const statement = db.prepare(query);
        if (!query.includes("daily_date")) return statement;
        vi.setSystemTime(Date.now() + 2 * SECOND);
        return statement;
      },
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database;
    const todays = { player, zone: null, today: TODAY };
    const ctx = createExecutionContext();
    const begun = await startDailyGame({ ...dailyEnv, DB: readingTakes2s }, ctx, todays);
    await waitOnExecutionContext(ctx);
    const startedAt = (await gameRow(player.id))!.started_at as number;
    expect(startedAt).toBeGreaterThan(START);
    expect(begun).toMatchObject({ status: "playing", game: { startedAt, endsAt: endsAt(startedAt) } });
  });

  it("is one attempt: started again, or after a reload, it resumes the same game without restarting the clock", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Breaking Bad");
    vi.setSystemTime(START + 30 * SECOND);
    const resumed = { status: "playing", game: { day: TODAY, initials: INITIALS, startedAt: START, endsAt: endsAt(START), found: found("Breaking Bad"), stuckHint: STUCK_HINT }, serverNow: START + 30 * SECOND };
    expect((await start(as)).body).toEqual(resumed);
    expect((await today(as)).body).toEqual(resumed);
    expect(await gameRow(player.id)).toEqual({ started_at: START });
  });

  it("answers a game whose clock ran out with its result, never a new game", async () => {
    const { as } = await newPlayer();
    await started(as);
    await enter(as, "Bugs Bunny");
    vi.setSystemTime(endsAt(START));
    const result = await ended(as);
    vi.setSystemTime(endsAt(START) + HOUR_MS);
    expect((await start(as)).body).toEqual({ status: "ended", result });
    expect((await enter(as, "Big Ben")).body).toEqual({ result: "too_late" });
  });
});

describe("an entry", () => {
  it("credits an entity once, however it is typed: again it is already found", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    expect(await enter(as, "Breaking Bad")).toEqual({ status: 200, body: { result: "accepted", ...named("Breaking Bad"), receipt: expect.any(String) } });
    expect(await enter(as, "  breaking   BAD ")).toEqual({ status: 200, body: { result: "already_found", ...named("Breaking Bad") } });
    expect(await answersOf(player.id)).toBe(1);
  });

  it("credits an entity once by whichever of its aliases, keeping the alias it was named by", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    expect((await enter(as, "Bob Banner")).body).toMatchObject({ result: "accepted", entityId: entityIds["Bruce Banner"], alias: "Bob Banner" });
    expect((await enter(as, "Bruce Banner")).body).toMatchObject({ result: "already_found", alias: "Bruce Banner" });
    const answer = await db.prepare("SELECT entity_id, alias_id, entry FROM daily_answers WHERE player_id = ?").bind(player.id).first();
    expect(answer).toEqual({ entity_id: entityIds["Bruce Banner"], alias_id: await aliasIdOf(entityIds["Bruce Banner"]!, "Bob Banner", INITIALS), entry: "Bob Banner" });
  });

  it("counts a find by the alias it matched, once per game: another player's game counts it again", async () => {
    const bruceBanner = entityIds["Bruce Banner"]!;
    const playCounts = async () => [await playCountOf(bruceBanner, "Bob Banner", INITIALS), await playCountOf(bruceBanner, "Bruce Banner", INITIALS)];
    const [bobBefore, bruceBefore] = await playCounts();
    const first = await newPlayer();
    await started(first.as);
    for (const text of ["Bob Banner", "bob banner", "Bruce Banner"]) await enter(first.as, text);
    expect(await playCounts()).toEqual([bobBefore! + 1, bruceBefore]);
    const second = await newPlayer();
    await started(second.as);
    await enter(second.as, "Bob Banner");
    expect(await playCounts()).toEqual([bobBefore! + 2, bruceBefore]);
  });

  it("that is misspelt is offered its correction, the start having loaded the spellings, and credited when the label is sent", async () => {
    await setSetting("typo_suggestions_enabled", true);
    forgetTypoCandidates();
    const { as } = await newPlayer();
    await started(as);
    expect((await enter(as, "Braking Bad")).body).toEqual({ result: "corrected", name: "Breaking Bad" });
    expect((await enter(as, "Breaking Bad")).body.result).toBe("accepted");
  });

  it("that is misspelt before this Worker holds the spellings waits for them to load, and is offered its correction", async () => {
    await setSetting("typo_suggestions_enabled", true);
    const { as } = await newPlayer();
    await started(as);
    forgetTypoCandidates();
    expect((await enter(as, "Braking Bad")).body).toEqual({ result: "corrected", name: "Breaking Bad" });
  });

  it("loads the spellings once when the Daily is read: the settings and the initials' aliases, which a second read skips", async () => {
    await setSetting("typo_suggestions_enabled", true);
    forgetTypoCandidates();
    const { as } = await newPlayer();
    const tripsOfRead = async () => {
      const { db: counted, trips } = countingDb(db);
      expect((await today({ ...as, env: { ...dailyEnv, DB: counted } })).body.status).toBe("not_started");
      return trips.n;
    };
    const first = await tripsOfRead();
    expect(first - (await tripsOfRead())).toBe(2);
  });

  it("that is no alias under the initials is not counted, with a receipt to report it", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    expect((await enter(as, "Blue Banana")).body).toEqual({ result: "not_counted", receipt: expect.any(String) });
    expect(await answersOf(player.id)).toBe(0);
  });

  it("counts until the game's time runs out, by when the server received it", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    vi.setSystemTime(endsAt(START) - 1);
    expect((await enter(as, "Bad Bunny")).body.result).toBe("accepted");
    vi.setSystemTime(endsAt(START));
    expect((await enter(as, "Big Ben")).body).toEqual({ result: "too_late" });
    expect(await answersOf(player.id)).toBe(1);
  });

  it("is refused for a Daily the player hasn't started", async () => {
    const { as } = await newPlayer();
    expect(await enter(as, "Big Ben")).toEqual({ status: 404, body: { error: "That Daily isn't started." } });
    expect(await enter(as, "Big Ben", TODAY + 1)).toEqual({ status: 404, body: { error: "That Daily isn't started." } });
  });

  it("is a bounded text and a day, and nothing else", async () => {
    const { as } = await newPlayer();
    await started(as);
    expect(await enter(as, "   ")).toEqual({ status: 400, body: { error: "Type a name of up to 80 characters." } });
    const badRequest = { status: 400, body: { error: "Bad request." } };
    expect(await call("POST", "/api/daily/entries", as, { text: "Big Ben" })).toEqual(badRequest);
    expect(await call("POST", "/api/daily/entries", as, { day: "today", text: "Big Ben" })).toEqual(badRequest);
    expect(await call("POST", "/api/daily/entries", as, { day: TODAY, text: "Big Ben", initials: "BB" })).toEqual(badRequest);
  });
});

describe("the length", () => {
  /** The setting at `value` for this test, then back to what the migration seeds. */
  async function setForTest(name: string, value: unknown, seeded: unknown) {
    await setSetting(name, value);
    onTestFinished(() => setSetting(name, seeded));
  }

  it("is a hard day's daily_hard_seconds: entries count until then, and the game is over from then", async () => {
    const startedAt = await freshDaily();
    await setForTest("daily_hard_weekdays", [weekdayOf(dayDate(lastDay))], []);
    await setSetting("daily_hard_seconds", HARD_SECONDS);
    const { as } = await newPlayer();
    expect((await today(as)).body).toEqual({ status: "not_started", day: lastDay, seconds: HARD_SECONDS });
    expect((await started(as)).game).toMatchObject({ startedAt, endsAt: endsAt(startedAt, HARD_SECONDS) });
    vi.setSystemTime(endsAt(startedAt, HARD_SECONDS) - 1);
    expect((await enter(as, "Big Ben", lastDay)).body.result).toBe("accepted");
    vi.setSystemTime(endsAt(startedAt, HARD_SECONDS));
    expect((await enter(as, "Bad Bunny", lastDay)).body).toEqual({ result: "too_late" });
    expect((await today(as)).body.status).toBe("ended");
  });

  it("is read when a game starts: a change applies to the next game started that day, not to one under way", async () => {
    const startedAt = await freshDaily();
    const underWay = await newPlayer();
    await started(underWay.as);
    await setForTest("daily_easy_seconds", 60, EASY_SECONDS);
    const { as } = await newPlayer();
    expect((await today(as)).body).toEqual({ status: "not_started", day: lastDay, seconds: 60 });
    expect((await started(as)).game).toMatchObject({ endsAt: endsAt(startedAt, 60) });
    vi.setSystemTime(endsAt(startedAt, 60));
    expect((await today(as)).body.status).toBe("ended");
    expect((await today(underWay.as)).body).toMatchObject({ status: "playing", game: { endsAt: endsAt(startedAt) } });
    expect((await enter(underWay.as, "Big Ben", lastDay)).body.result).toBe("accepted");
  });

  it("puts a game on the boards once its own length is over", async () => {
    const startedAt = await freshDaily();
    await setForTest("daily_hard_weekdays", [weekdayOf(dayDate(lastDay))], []);
    await setSetting("daily_hard_seconds", HARD_SECONDS);
    const { as } = await newPlayer("Hal");
    await started(as);
    await enter(as, "Big Ben", lastDay);
    const myScore = async () => (await call("GET", "/api/friends", as)).body.players.find((row: { name: string }) => row.name === "Hal").score;
    vi.setSystemTime(endsAt(startedAt) + SECOND);
    expect(await myScore()).toBeNull();
    vi.setSystemTime(endsAt(startedAt, HARD_SECONDS));
    expect(await myScore()).toBe(1);
  });

  it("is refused out of its limits, as every setting is", async () => {
    await freshDaily();
    await setForTest("daily_easy_seconds", 5, EASY_SECONDS);
    const { as } = await newPlayer();
    expect((await start(as)).status).toBe(500);
  });
});

describe("the end", () => {
  it("comes on the server's clock only: a moment before it the game is still played, and nothing is revealed", async () => {
    const { as } = await newPlayer();
    await started(as);
    vi.setSystemTime(endsAt(START) - 1);
    expect((await today(as)).body).toMatchObject({ status: "playing", serverNow: endsAt(START) - 1 });
    expect((await gameOf(as)).body).toMatchObject({ status: "playing", serverNow: endsAt(START) - 1 });
  });

  it("reveals the entities named, the best-known ones missed, and the streak", async () => {
    const startedAt = await freshDaily();
    const { as } = await newPlayer();
    await started(as);
    await enter(as, "Bugs Bunny", lastDay);
    vi.setSystemTime(startedAt + SECOND);
    await enter(as, "Breaking Bad", lastDay);
    vi.setSystemTime(endsAt(startedAt));
    const missed = NAMES.filter((label) => label !== "Bugs Bunny" && label !== "Breaking Bad").slice(0, 10).map(named);
    expect(await ended(as)).toEqual({ day: lastDay, initials: INITIALS, found: found("Bugs Bunny", "Breaking Bad"), othersFound: [], missed, streak: 1, best: 1 });
  });

  it("keeps the streak with nothing named, and carries an existing streak on", async () => {
    const { player, as } = await newPlayer();
    for (const day of [TODAY - 9, TODAY - 8, TODAY - 7, TODAY - 3, TODAY - 2, TODAY - 1]) await addDailyGame(player.id, day);
    await started(as);
    vi.setSystemTime(endsAt(START));
    expect(await ended(as)).toMatchObject({ found: [], streak: 4, best: 4 });
    expect(await meOf(as)).toMatchObject({ streak: 4, best: 4, lastDailyDay: TODAY });
  });

  it("is what another device of the player sees: the same result and streak", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Bad Bunny");
    vi.setSystemTime(endsAt(START));
    const result = await ended(as);
    // Signed in there, the other device holds the account's token too.
    const secondDevice = await tokenOf(player);
    expect((await today({ token: secondDevice })).body).toEqual({ status: "ended", result });
    expect(await meOf({ token: secondDevice })).toMatchObject({ streak: 1, lastDailyDay: TODAY });
  });
});

describe("names other players found", () => {
  const MY_FINDS = ["Breaking Bad", "Bad Bunny"];

  async function playedBy(...entries: string[]) {
    const { as } = await newPlayer("Other player");
    await started(as);
    for (const text of entries) expect((await enter(as, text, lastDay)).body).toMatchObject({ result: "accepted" });
  }

  /** My game of the fresh Daily, with MY_FINDS, once over. */
  async function myResult(startedAt: number) {
    const { as } = await newPlayer();
    await started(as);
    for (const text of MY_FINDS) await enter(as, text, lastDay);
    vi.setSystemTime(endsAt(startedAt));
    return ended(as);
  }

  const foundBy = (label: string, count: number, alias = label) => ({ ...named(label), alias, foundBy: count });
  const wellKnownBesides = (...labels: string[]) => NAMES.filter((label) => !labels.includes(label)).map(named);

  it("lists them first, most found first with how many found each, then well-known ones to 10 in all, none twice", async () => {
    const startedAt = await freshDaily();
    await playedBy("Big Ben", "Bugs Bunny");
    await playedBy("Big Ben");
    await playedBy("Big Ben", "Bugs Bunny", "Blue Bell");
    const result = await myResult(startedAt);
    expect(result.othersFound).toEqual([foundBy("Big Ben", 3), foundBy("Bugs Bunny", 2), foundBy("Blue Bell", 1)]);
    expect(result.missed).toEqual(wellKnownBesides(...MY_FINDS, "Big Ben", "Bugs Bunny", "Blue Bell"));
    expect(result.othersFound.length + result.missed.length).toBe(10);
  });

  it("never lists a name the player found", async () => {
    const startedAt = await freshDaily();
    await playedBy("Breaking Bad", "Bugs Bunny");
    await playedBy("Bad Bunny");
    const result = await myResult(startedAt);
    expect(result.othersFound).toEqual([foundBy("Bugs Bunny", 1)]);
    expect(result.missed).toEqual(wellKnownBesides(...MY_FINDS, "Bugs Bunny").slice(0, 9));
  });

  it("shows each by the alias most of its finders typed", async () => {
    const startedAt = await freshDaily();
    await playedBy("Bob Banner");
    await playedBy("Bruce Banner");
    await playedBy("Bob Banner");
    expect((await myResult(startedAt)).othersFound).toEqual([foundBy("Bruce Banner", 3, "Bob Banner")]);
  });

  it("is the well-known list alone while no other player has found a name", async () => {
    const startedAt = await freshDaily();
    await playedBy();
    const result = await myResult(startedAt);
    expect(result.othersFound).toEqual([]);
    expect(result.missed).toEqual(wellKnownBesides(...MY_FINDS));
  });
});

describe("the streak", () => {
  it("counts a date from the moment its game starts, played to the end or not", async () => {
    const { as } = await newPlayer();
    expect(await meOf(as)).toMatchObject({ streak: 0, best: 0, lastDailyDay: null });
    await started(as);
    expect(await meOf(as)).toMatchObject({ streak: 1, best: 1, lastDailyDay: TODAY });
  });

  it("lives through the day after its last date, and is gone the day after that, keeping the best", async () => {
    const { player, as } = await newPlayer();
    for (const day of [TODAY - 5, TODAY - 4, TODAY - 3, TODAY - 1]) await addDailyGame(player.id, day);
    expect(await meOf(as)).toMatchObject({ streak: 1, best: 3, lastDailyDay: TODAY - 1 });
    vi.setSystemTime(START + 24 * HOUR_MS);
    expect(await meOf(as)).toMatchObject({ streak: 0, best: 3 });
  });

  it("is a player's own: another's games never count", async () => {
    const ann = await newPlayer("Ann");
    const bob = await newPlayer("Bob");
    await addDailyGame(ann.player.id, TODAY - 1);
    await started(bob.as);
    expect(await meOf(bob.as)).toMatchObject({ streak: 1 });
    expect(await meOf(ann.as)).toMatchObject({ streak: 1, lastDailyDay: TODAY - 1 });
  });
});

describe("dates", () => {
  it("are the player's own: a game started before local midnight keeps its date, its entries and its streak day after it", async () => {
    const zone = "Asia/Kolkata";
    const { as } = await newPlayer();
    const as_ = { ...as, zone };
    // 23:59:30 IST on the 10th is 18:29:30 UTC.
    const beforeMidnight = Date.parse("2027-03-10T18:29:30Z");
    vi.setSystemTime(beforeMidnight);
    expect((await started(as_)).game).toMatchObject({ day: TODAY, startedAt: beforeMidnight });
    vi.setSystemTime(beforeMidnight + 40 * SECOND);
    expect((await today(as_)).body).toEqual({ status: "not_started", day: TODAY + 1, seconds: EASY_SECONDS });
    expect((await enter(as_, "Big Ben")).body.result).toBe("accepted");
    expect(await meOf(as_)).toMatchObject({ streak: 1, lastDailyDay: TODAY });
    vi.setSystemTime(endsAt(beforeMidnight));
    expect((await gameOf(as_)).body).toMatchObject({ status: "ended", result: { day: TODAY, found: found("Big Ben") } });
  });

  it("each game is read by its date: one never started is not found, and a date past any Daily is refused", async () => {
    const { as } = await newPlayer();
    expect(await gameOf(as)).toEqual({ status: 404, body: { error: "That Daily isn't started." } });
    for (const day of ["0", "100001", "1.5", "today"]) expect((await call("GET", `/api/daily/games/${day}`, as)).status, day).toBe(400);
  });

  it("ahead of UTC, the next date's Daily is today's", async () => {
    const { as } = await newPlayer();
    expect((await today({ ...as, zone: "Pacific/Kiritimati" })).body).toEqual({ status: "not_started", day: TODAY + 1, seconds: EASY_SECONDS });
    expect((await today({ ...as, zone: "Pacific/Honolulu" })).body).toEqual({ status: "not_started", day: TODAY, seconds: EASY_SECONDS });
  });

  it("follow the player's stored zone: a zone sent after a game can't open yesterday's or tomorrow's Daily that day", async () => {
    const { player, as } = await newPlayer();
    await started({ ...as, zone: "UTC" });
    vi.setSystemTime(endsAt(START));
    // 10:01 UTC on the 10th is 22:01 on the 9th in Etc/GMT+12, 00:01 on the 11th in Etc/GMT-14.
    for (const zone of ["Etc/GMT+12", "Etc/GMT-14"]) {
      expect((await today({ ...as, zone })).body).toMatchObject({ status: "ended", result: { day: TODAY } });
      expect((await start({ ...as, zone })).body).toMatchObject({ status: "ended", result: { day: TODAY } });
    }
    expect(await count("daily_games", "player_id = ?", player.id)).toBe(1);
  });

  it("of a traveller (Delhi to New York) come one by one: each played once, in order, none skipped", async () => {
    const { as } = await newPlayer();
    const delhi = { ...as, zone: "Asia/Kolkata" };
    const newYork = { ...as, zone: "America/New_York" };
    const play = async (as_: Call, at: number) => {
      vi.setSystemTime(at);
      const game = (await started(as_)).game;
      vi.setSystemTime(endsAt(at));
      return game.day;
    };
    // 19:30 in Delhi on the 10th.
    expect(await play(delhi, START + 4 * HOUR_MS)).toBe(TODAY);
    // Landed: 16:00 on the 10th in New York, already the 11th in Delhi, whose dates the player is still on.
    expect(await play(newYork, START + 10 * HOUR_MS)).toBe(TODAY + 1);
    // 08:00 on the 11th in New York: the 11th is played; New York's dates take over once both zones are past it.
    vi.setSystemTime(START + 26 * HOUR_MS);
    expect((await start(newYork)).body).toMatchObject({ status: "ended", result: { day: TODAY + 1 } });
    // 01:00 on the 12th in New York.
    expect(await play(newYork, START + 44 * HOUR_MS)).toBe(TODAY + 2);
    expect(await meOf(newYork)).toMatchObject({ streak: 3, lastDailyDay: TODAY + 2 });
  });

  it("move to a zone asked for only while both show the same date: until then, the stored zone's Daily stays theirs", async () => {
    const { player, as } = await newPlayer();
    await started({ ...as, zone: "UTC" });
    const inKolkata = { ...as, zone: "Asia/Kolkata" };
    const zoneOf = async () => (await db.prepare("SELECT time_zone FROM players WHERE id = ?").bind(player.id).first<{ time_zone: string }>())!.time_zone;
    // 23:00 UTC on the 10th is 04:30 on the 11th in Kolkata: the player's date is still the 10th.
    vi.setSystemTime(Date.parse("2027-03-10T23:00:00Z"));
    expect((await start(inKolkata)).body).toMatchObject({ status: "ended", result: { day: TODAY } });
    expect(await zoneOf()).toBe("UTC");
    // 00:30 UTC on the 11th: the 11th in both zones.
    vi.setSystemTime(Date.parse("2027-03-11T00:30:00Z"));
    expect((await started(inKolkata)).game.day).toBe(TODAY + 1);
    expect(await zoneOf()).toBe(validZone("Asia/Kolkata"));
  });
});

describe("a report", () => {
  const reportsOf = async () =>
    (await db.prepare("SELECT reason, initials, entry, entity_id, occurrences FROM entry_reviews ORDER BY reason, entry").all()).results;

  it("from the reveal records an entity named as one that shouldn't count, an entry not counted as one that should", async () => {
    const { as } = await newPlayer();
    await started(as);
    const notCounted = (await enter(as, "Blue Banana")).body.receipt;
    expect(await report(as, notCounted)).toEqual({ status: 409, body: { error: "That game is still being played." } });
    await enter(as, "Big Brother");
    vi.setSystemTime(endsAt(START));
    const result = await ended(as);
    for (const receipt of [notCounted, result.found[0]!.receipt]) expect(await report(as, receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([
      { reason: "should_count", initials: INITIALS, entry: "blue banana", entity_id: null, occurrences: 1 },
      { reason: "should_not_count", initials: INITIALS, entry: "big brother", entity_id: entityIds["Big Brother"], occurrences: 1 },
    ]);
  });

  it("names an entity named by the text the player typed, shown as the alias it matched, the same in the answer, the game resumed and its result", async () => {
    const { as } = await newPlayer();
    await started(as);
    const answer = (await enter(as, "bob banner")).body;
    const bobBanner = { entityId: entityIds["Bruce Banner"], alias: "Bob Banner", entityClass: "person" };
    expect(answer).toEqual({ result: "accepted", ...bobBanner, receipt: expect.any(String) });
    expect((await today(as)).body.game.found).toEqual([{ ...bobBanner, receipt: answer.receipt }]);
    vi.setSystemTime(endsAt(START));
    expect((await ended(as)).found).toEqual([{ ...bobBanner, receipt: answer.receipt }]);
    expect(await report(as, answer.receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([{ reason: "should_not_count", initials: INITIALS, entry: "bob banner", entity_id: entityIds["Bruce Banner"], occurrences: 1 }]);
  });

  it("is taken for an hour after the game ends, and only with a receipt the server signed for the Daily's initials", async () => {
    const { as } = await newPlayer();
    await started(as);
    const receipt = (await enter(as, "Blue Banana")).body.receipt;
    vi.setSystemTime(endsAt(START) + HOUR_MS - 1);
    const forged = await signJson(SECRET, { initials: "RP", text: "Blue Banana", kind: "should_count" }, "entry-receipt");
    expect(await report(as, forged)).toEqual({ status: 400, body: { error: "That entry can't be reported." } });
    expect((await report(as, receipt)).status).toBe(200);
    vi.setSystemTime(endsAt(START) + HOUR_MS);
    expect(await report(as, receipt)).toEqual({ status: 409, body: { error: "Reports on that game are closed." } });
  });

  it("is refused with a receipt from another player's Daily, though both played the same initials", async () => {
    const ann = await newPlayer("Ann");
    const bob = await newPlayer("Bob");
    await started(ann.as);
    await started(bob.as);
    const annsReceipt = (await enter(ann.as, "Blue Banana")).body.receipt;
    vi.setSystemTime(endsAt(START));
    expect(await report(bob.as, annsReceipt)).toEqual({ status: 400, body: { error: "That entry can't be reported." } });
    expect(await reportsOf()).toEqual([]);
    expect(await report({ token: newToken() }, annsReceipt)).toEqual({ status: 404, body: { error: "That Daily isn't started." } });
  });
});

describe("the boards", () => {
  it("show each friend's score of today's Daily once their game is over, and rank the day's games that are", async () => {
    const zoe = await newPlayer("Zoe");
    const max = await newPlayer("Max");
    const kim = (await makePlayer("Kim")).token;
    await call("POST", "/api/friends", zoe.as, { code: max.player.friend_code });
    for (const [as, labels] of [[zoe.as, ["Big Ben"]], [max.as, ["Big Ben", "Bad Bunny"]], [{ token: kim }, ["Big Ben", "Bad Bunny", "Bugs Bunny"]]] as const) {
      await started(as);
      for (const label of labels) await enter(as, label);
    }
    const friends = async () => Object.fromEntries((await call("GET", "/api/friends", zoe.as)).body.players.map((row: { name: string; score: number | null }) => [row.name, row.score]));
    expect(await friends()).toEqual({ Zoe: null, Max: null });
    forgetBoards();
    expect((await call("GET", "/api/leaderboard", zoe.as)).body).toMatchObject({ me: null });
    vi.setSystemTime(endsAt(START));
    expect(await friends()).toEqual({ Zoe: 1, Max: 2 });
    forgetBoards();
    const board = (await call("GET", "/api/leaderboard", zoe.as)).body;
    const ranked = board.top.filter((row: { name: string }) => ["Zoe", "Max", "Kim"].includes(row.name));
    // Everyone is on the boards, friends or not.
    expect(ranked.map((row: { name: string; score: number; me: boolean }) => [row.name, row.score, row.me])).toEqual([
      ["Kim", 3, false],
      ["Max", 2, false],
      ["Zoe", 1, true],
    ]);
    expect(board).toMatchObject({ day: TODAY, me: { score: 1 } });
    expect(board.me.rank).toBe(board.top.findIndex((row: { me: boolean }) => row.me) + 1);
  });

  it("leave out an entity deleted since it was named: from the reveal, the score and the boards", async () => {
    const pia = await newPlayer("Pia");
    const removed = entityIds["Bugs Bunny"]!;
    await started(pia.as);
    await enter(pia.as, "Bugs Bunny");
    await enter(pia.as, "Breaking Bad");
    vi.setSystemTime(endsAt(START));
    await db.prepare("UPDATE entities SET deleted_at = ? WHERE id = ?").bind(START, removed).run();
    onTestFinished(async () => void (await db.prepare("UPDATE entities SET deleted_at = NULL WHERE id = ?").bind(removed).run()));
    expect((await ended(pia.as)).found).toEqual(found("Breaking Bad"));
    expect(Object.fromEntries((await call("GET", "/api/friends", pia.as)).body.players.map((row: { name: string; score: number | null }) => [row.name, row.score]))).toEqual({ Pia: 1 });
    forgetBoards();
    expect((await call("GET", "/api/leaderboard", pia.as)).body).toMatchObject({ me: { score: 1 } });
  });

  it("list the longest streaks alive, each with its best", async () => {
    const lea = await newPlayer("Lea");
    for (const day of [TODAY - 6, TODAY - 5, TODAY - 4, TODAY - 3, TODAY - 2, TODAY - 1]) await addDailyGame(lea.player.id, day);
    const gus = await newPlayer("Gus");
    for (const day of [TODAY - 9, TODAY - 8, TODAY - 7, TODAY - 6, TODAY - 5, TODAY - 4, TODAY - 3]) await addDailyGame(gus.player.id, day);
    forgetBoards();
    const streaks = (await call("GET", "/api/leaderboard", lea.as)).body.streaks.filter((row: { name: string }) => ["Lea", "Gus"].includes(row.name));
    expect(streaks.map((row: { name: string; streak: number; best: number; me: boolean }) => [row.name, row.streak, row.best, row.me])).toEqual([["Lea", 6, 6, true]]);
  });
});

// retry: the limiter counts in fixed windows, so a run that crosses into the next one sees a fresh budget.
describe("the rate limit", { retry: 1 }, () => {
  it("holds an account's reads of its Daily and its games to the play budget", async () => {
    const { as } = await newPlayer();
    await started(as);
    for (let sent = 0; sent < BUDGETS.PLAY_LIMITER.limit - 1; sent++) expect((await (sent % 2 ? today(as) : gameOf(as))).status).toBe(200);
    expect(await today(as)).toEqual({ status: 429, body: { error: "Too many requests. Take a breath and try again in a minute." } });
    expect((await gameOf(as)).status).toBe(429);
  });
});

describe("the write budget", () => {
  it("is a few rows per game: a start, and three per entity named", async () => {
    const { db: counted, trips } = countingDb(db);
    const { player, as } = await newPlayer();
    // A zone stored already, as a player who has opened the app has: storing a first zone writes rows once.
    await db.prepare("UPDATE players SET time_zone = 'UTC' WHERE id = ?").bind(player.id).run();
    const as_ = { ...as, env: { ...dailyEnv, DB: counted } as Env };
    const written = async (step: () => Promise<unknown>) => {
      const before = trips.rowsWritten;
      await step();
      return trips.rowsWritten - before;
    };
    const cost = {
      start: await written(() => start(as_)),
      named: await written(() => enter(as_, "Bruce Banner")),
      namedAgain: await written(() => enter(as_, "Bruce Banner")),
      over: await written(async () => {
        vi.setSystemTime(endsAt(START));
        await today(as_);
      }),
    };
    // The start: the game's row and its place in daily_games_daily_date; a name: its row, its place in
    // daily_answers_daily_date, and its alias's play count. Nothing is written when the game is over.
    expect(cost).toEqual({ start: 2, named: 3, namedAgain: 0, over: 0 });
  });
});

// Solo practice (#194), through its endpoints: the server keeps nothing of a game, so everything it enforces (the
// initials, the clock, a name counting once) rides on the signed token and the request.
import { DIFFICULTY_LEVELS, ENTRY_MAX_LENGTH, HOUR_MS, NO_INITIALS_YET, type NewSoloGame, type SoloGame, TOO_FEW_AT_LEVELS, b64url, fromB64url, fromUtf8, signJson, utf8 } from "@initle/core";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { forgetStuckHints } from "../src/names/stuck-hint";
import { forgetTypoCandidates } from "../src/names/typo-candidates";
import worker from "../src/index";
import { BUDGETS } from "../src/platform/rate-limits";
import { addEntity, countingDb, db, failingDb, makePlayer, playCountOf, setDaily, setSetting } from "./helpers";

const SECRET = "test-solo-secret";
const soloEnv = { ...env, PROGRESS_SECRET: SECRET } as Env;
const START = Date.parse("2026-12-27T10:00:00.000Z");
const MINUTE = 60_000;
const INITIALS = "RP";
/** Under RP, most viewed first. The reveal lists 10 entities, so two of the 12 are left out of it. */
const NAMES = [
  "Robert Pattinson",
  "Robert Plant",
  "Ricky Ponting",
  "Rosamund Pike",
  "River Phoenix",
  "Richard Pryor",
  "Ron Perlman",
  "Ryan Phillippe",
  "Rachel Platten",
  "Rohtang Pass",
  "Royal Pains",
  "Rajesh Pilot",
];
/** The entity class of each of NAMES that isn't a person. */
const CLASSES: Record<string, string> = { "Rohtang Pass": "place", "Royal Pains": "tv series" };
const classOf = (label: string) => CLASSES[label] ?? "person";
const entityIds: Record<string, number> = {};
let requests = 0;

/** A POST as a new device each time (its own IP, so no test spends another's rate limit), or as `token`'s player. */
async function post(path: string, body: unknown, options: { token?: string; env?: Env } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.194.${++requests >> 8}.${requests & 255}` };
  if (options.token) headers["x-initle-token"] = options.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { method: "POST", headers, body: JSON.stringify(body) }), options.env ?? soloEnv, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as any };
}

async function startGame(durationMs = MINUTE, options: { env?: Env } = {}): Promise<NewSoloGame> {
  const started = await post("/api/solo/games", { durationMs, levels: DIFFICULTY_LEVELS }, options);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  return started.body;
}

const enter = (game: Pick<SoloGame, "token">, text: string, foundEntityIds: number[] = []) => post("/api/solo/entries", { token: game.token, text, foundEntityIds });
const reveal = (game: Pick<SoloGame, "token">, foundEntityIds: number[] = []) => post("/api/solo/reveal", { token: game.token, foundEntityIds });
const named = (label: string) => ({ entityId: entityIds[label], alias: label, entityClass: classOf(label) });
const report = (game: Pick<SoloGame, "token">, receipt: string) => post("/api/solo/reports", { token: game.token, receipt });
const endEarly = (game: Pick<SoloGame, "token">) => post("/api/solo/endings", { token: game.token });

/** The receipt an entry is answered with: what a report on it must carry. */
async function receiptFor(game: Pick<SoloGame, "token">, text: string): Promise<string> {
  const entered = await enter(game, text);
  expect(entered.body.receipt, JSON.stringify(entered.body)).toEqual(expect.any(String));
  return entered.body.receipt;
}

const reviews = async () =>
  (await db.prepare("SELECT reason, initials, entry, entity_id, occurrences FROM entry_reviews ORDER BY reason, entry").all<{ reason: string; initials: string; entry: string; entity_id: number | null; occurrences: number }>()).results;

/** The same token with one of its signed values changed, its signature left as it was. */
function alterToken(token: string, change: Record<string, unknown>): string {
  const [body, mac] = token.split(".") as [string, string];
  const game = JSON.parse(fromUtf8(fromB64url(body)));
  return `${b64url(utf8(JSON.stringify({ ...game, ...change })))}.${mac}`;
}

/** Makes INITIALS the only playable initials, at Impossible: the lowest level asks for as many well-known entities as NAMES has. */
async function makeInitialsPlayable() {
  await setSetting("well_known_min_views", 1);
  await setSetting("level_impossible_min_well_known", NAMES.length);
  await setSetting("level_hard_min_well_known", 15);
  await setSetting("level_hard_max_well_known", 49);
}

/** The stuck hint's read (ENTITY_QUERIES.bestAnswerClasses), and the typo candidates' (typoCandidates), by their SQL. */
const HINT_QUERY = /WITH under AS/;
const TYPO_CANDIDATES_QUERY = /PARTITION BY a\.match_key/;

const clearDailies = () => db.prepare("DELETE FROM dailies").run();
/** Make INITIALS the Daily of `date`, and no other date's. */
async function setOnlyDaily(date: string) {
  await clearDailies();
  await setDaily(date, INITIALS);
}

beforeAll(async () => {
  for (const [rank, label] of NAMES.entries()) entityIds[label] = await addEntity(label, (NAMES.length - rank) * 1000, [], { className: classOf(label) });
  await makeInitialsPlayable();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(async () => {
  vi.useRealTimers();
  await db.prepare("DELETE FROM entry_reviews").run();
});

describe("starting a game", () => {
  it("draws playable initials and runs for the length picked, from now", async () => {
    const game = await startGame(90_000);
    expect(game).toEqual({ token: expect.any(String), initials: INITIALS, startedAt: START, endsAt: START + 90_000, stuckHintShownWithMsLeft: 60_000, stuckHint: null });
  });

  it("says when its stuck hint is due, 30 s in, and never reads the hint itself: the page asks for it then (#351, #359)", async () => {
    forgetStuckHints();
    const { db: failing, attempts } = failingDb(db, HINT_QUERY);
    const game = await startGame(90_000, { env: { ...soloEnv, DB: failing } });
    expect(game.stuckHintShownWithMsLeft).toBe(60_000);
    expect(attempts.n).toBe(0);
  });

  it("starts when warming its spellings fails: the failure is logged, and the game goes on (#359)", async () => {
    await setSetting("typo_suggestions_enabled", true);
    onTestFinished(() => setSetting("typo_suggestions_enabled", false));
    forgetTypoCandidates();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db: failing, attempts } = failingDb(db, TYPO_CANDIDATES_QUERY);
    const game = await startGame(MINUTE, { env: { ...soloEnv, DB: failing } });
    expect(game.initials).toBe(INITIALS);
    expect(attempts.n).toBe(1);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("takes a length on offer and nothing else", async () => {
    expect(await post("/api/solo/games", { durationMs: 45_000, levels: DIFFICULTY_LEVELS })).toEqual({ status: 400, body: { error: "Pick 60, 90, 120 seconds." } });
    expect(await post("/api/solo/games", { durationMs: MINUTE, levels: DIFFICULTY_LEVELS, initials: "ZZ" })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect(await post("/api/solo/games", null)).toEqual({ status: 400, body: { error: "Bad request." } });
  });

  it("takes one difficulty level or more, each once", async () => {
    const refused = { status: 400, body: { error: "Pick one level or more, each once." } };
    for (const levels of [undefined, [], ["extreme"], ["easy", "easy"], "impossible", { min: 2, max: 2 }]) {
      expect(await post("/api/solo/games", { durationMs: MINUTE, levels }), JSON.stringify(levels)).toEqual(refused);
    }
    expect(await post("/api/solo/games", { durationMs: MINUTE, letters: { min: 2, max: 2 } })).toEqual(refused);
  });

  it("draws initials at the levels picked, and says so when they have none left", async () => {
    await addEntity("Rhône", 1_000_000);
    await addEntity("Rome", 2_000_000);
    await setSetting("level_hard_min_well_known", 2);
    await setSetting("level_hard_max_well_known", 2);
    onTestFinished(makeInitialsPlayable);
    for (let game = 0; game < 5; game++) {
      expect((await post("/api/solo/games", { durationMs: MINUTE, levels: ["hard"] })).body.initials).toBe("R");
      expect((await post("/api/solo/games", { durationMs: MINUTE, levels: ["impossible"] })).body.initials).toBe(INITIALS);
    }
    expect(await post("/api/solo/games", { durationMs: MINUTE, levels: ["easy", "medium"] })).toEqual({ status: 400, body: { error: TOO_FEW_AT_LEVELS } });
  });

  it("fails closed when the Worker has no secret to sign the game with", async () => {
    const started = await post("/api/solo/games", { durationMs: MINUTE, levels: DIFFICULTY_LEVELS }, { env });
    expect(started).toEqual({ status: 503, body: { error: "Solo is unavailable right now. Try again soon." } });
  });

  it("says so, and starts nothing, while no initials are playable", async () => {
    await setSetting("level_impossible_min_well_known", NAMES.length + 1);
    onTestFinished(makeInitialsPlayable);
    const started = await post("/api/solo/games", { durationMs: MINUTE, levels: DIFFICULTY_LEVELS });
    expect(started).toEqual({ status: 503, body: { error: NO_INITIALS_YET } });
  });

  it("never gets a Daily's initials, today's or a later one, so its reveal can't show a Daily's entities early", async () => {
    onTestFinished(async () => void (await clearDailies()));
    const noInitials = { status: 503, body: { error: NO_INITIALS_YET } };
    for (const dailyDate of ["2026-12-27", "2027-01-03"]) {
      await setOnlyDaily(dailyDate);
      expect(await post("/api/solo/games", { durationMs: MINUTE, levels: DIFFICULTY_LEVELS }), dailyDate).toEqual(noInitials);
    }
    await setOnlyDaily("2026-12-25");
    expect((await startGame()).initials).toBe(INITIALS);
  });

  it("runs faster on a test Worker, by its time scale", async () => {
    const game = await startGame(MINUTE, { env: { ...soloEnv, TEST_TIME_SCALE: "5" } });
    expect(game.endsAt).toBe(START + 12_000);
  });
});

describe("an entry", () => {
  it("that is an alias under the initials is accepted, however it is typed, and never queued for review", async () => {
    const game = await startGame();
    const pattinson = { result: "accepted", ...named("Robert Pattinson"), receipt: expect.any(String) };
    expect(await enter(game, "Robert Pattinson")).toEqual({ status: 200, body: pattinson });
    expect(await enter(game, "  robert   pattinson ")).toEqual({ status: 200, body: pattinson });
    expect(await reviews()).toEqual([]);
  });

  it("counts once: an entity the player already has is answered as already found", async () => {
    const game = await startGame();
    const again = await enter(game, "robert plant", [entityIds["Robert Pattinson"]!, entityIds["Robert Plant"]!]);
    expect(again).toEqual({ status: 200, body: { result: "already_found", ...named("Robert Plant") } });
  });

  it("counts a find by the alias it matched once per game: not again once the browser lists it as found", async () => {
    const plantPlays = () => playCountOf(entityIds["Robert Plant"]!, "Robert Plant", INITIALS);
    const before = await plantPlays();
    const game = await startGame();
    await enter(game, "Robert Plant");
    await enter(game, "robert plant", [entityIds["Robert Plant"]!]);
    await enter(game, "Red Panda", [entityIds["Robert Plant"]!]);
    expect(await plantPlays()).toBe(before + 1);
    await enter(await startGame(), "Robert Plant");
    expect(await plantPlays()).toBe(before + 2);
  });

  it("that is misspelt is offered its correction, the start having loaded the spellings, credited only when the label is sent", async () => {
    await setSetting("typo_suggestions_enabled", true);
    forgetTypoCandidates();
    const game = await startGame();
    const { db: counted, trips } = countingDb(db);
    const firstMiss = await post("/api/solo/entries", { token: game.token, text: "Robert Patinson", foundEntityIds: [] }, { env: { ...soloEnv, DB: counted } });
    expect(firstMiss).toEqual({ status: 200, body: { result: "corrected", name: "Robert Pattinson" } });
    // The match alone: the settings are held from the start's draw.
    expect(trips.n).toBe(1);
    expect(await enter(game, "Robert Pattinson")).toEqual({ status: 200, body: { result: "accepted", ...named("Robert Pattinson"), receipt: expect.any(String) } });
    expect(await reviews()).toEqual([]);
  });

  it("that is misspelt before this Worker holds the spellings waits for them to load, and is offered its correction", async () => {
    await setSetting("typo_suggestions_enabled", true);
    const game = await startGame();
    forgetTypoCandidates();
    expect(await enter(game, "Robert Patinson")).toEqual({ status: 200, body: { result: "corrected", name: "Robert Pattinson" } });
  });

  it("that is no alias under the initials is not counted, with a receipt to report it, and queues nothing by itself", async () => {
    const game = await startGame();
    expect(await enter(game, "Red Panda")).toEqual({ status: 200, body: { result: "not_counted", receipt: expect.any(String) } });
    expect(await reviews()).toEqual([]);
  });

  it("counts until the game's time runs out, by when the server received it", async () => {
    const game = await startGame();
    vi.setSystemTime(game.endsAt - 1);
    expect((await enter(game, "Robert Plant")).body.result).toBe("accepted");
    vi.setSystemTime(game.endsAt);
    expect(await enter(game, "Ricky Ponting")).toEqual({ status: 200, body: { result: "too_late" } });
    expect(await enter(game, "Red Panda")).toEqual({ status: 200, body: { result: "too_late" } });
    expect(await reviews()).toEqual([]);
  });

  it("is a bounded text with the game's token and the entities found, and nothing else", async () => {
    const game = await startGame();
    const tooLong = { status: 400, body: { error: `Type a name of up to ${ENTRY_MAX_LENGTH} characters.` } };
    expect(await enter(game, "x".repeat(ENTRY_MAX_LENGTH + 1))).toEqual(tooLong);
    expect(await enter(game, "   ")).toEqual(tooLong);
    const badRequest = { status: 400, body: { error: "Bad request." } };
    expect(await post("/api/solo/entries", { token: game.token, text: "Robert Plant" })).toEqual(badRequest);
    expect(await post("/api/solo/entries", { token: game.token, text: "Robert Plant", foundEntityIds: ["1"] })).toEqual(badRequest);
    expect(await post("/api/solo/entries", { token: game.token, text: "Robert Plant", foundEntityIds: [], initials: "RP" })).toEqual(badRequest);
  });
});

describe("a game's token", () => {
  const refused = { status: 400, body: { error: "That game can't be played any more. Start a new one." } };

  it("is refused once its initials or its clock are changed", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    vi.setSystemTime(game.endsAt);
    const longer = { token: alterToken(game.token, { endsAt: game.endsAt + MINUTE }) };
    expect(await enter(longer, "Robert Plant")).toEqual(refused);
    const otherInitials = { token: alterToken(game.token, { initials: "RB" }) };
    expect(await enter(otherInitials, "Robert Plant")).toEqual(refused);
    expect(await reveal(otherInitials)).toEqual(refused);
    expect(await report(otherInitials, receipt)).toEqual(refused);
    expect(await reviews()).toEqual([]);
  });

  it("is refused when the server didn't sign it as a Solo game", async () => {
    const game = { initials: INITIALS, startedAt: START, endsAt: START + MINUTE };
    expect(await enter({ token: "not-a-token" }, "Robert Plant")).toEqual(refused);
    expect(await enter({ token: await signJson("another-secret", game, "solo-game") }, "Robert Plant")).toEqual(refused);
    expect(await enter({ token: await signJson(SECRET, game, "google-state") }, "Robert Plant")).toEqual(refused);
  });
});

describe("the reveal", () => {
  it("is refused while the game is being played, so an entity it lists can't still be typed", async () => {
    const game = await startGame();
    vi.setSystemTime(game.endsAt - 1);
    expect(await reveal(game)).toEqual({ status: 409, body: { error: "That game is still being played." } });
  });

  it("lists the best-known entities the player missed, most viewed first", async () => {
    const game = await startGame();
    vi.setSystemTime(game.endsAt);
    const found = ["Robert Pattinson", "Ricky Ponting"];
    const revealed = await reveal(game, found.map((label) => entityIds[label]!));
    const missed = NAMES.filter((label) => !found.includes(label)).slice(0, 10);
    expect(revealed).toEqual({ status: 200, body: { missed: missed.map(named) } });
  });
});

describe("ending a game early", () => {
  it("stops its clock when asked: the game it answers takes no more entries, and opens its reveal and reports", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    vi.setSystemTime(START + 10_000);
    const ended = await endEarly(game);
    expect(ended.status).toBe(200);
    expect(ended.body).toMatchObject({ initials: game.initials, startedAt: game.startedAt, endsAt: START + 10_000 });
    expect((await enter(ended.body, "Robert Plant")).body).toEqual({ result: "too_late" });
    expect((await reveal(ended.body)).status).toBe(200);
    expect(await report(ended.body, receipt)).toEqual({ status: 200, body: { ok: true } });
  });

  it("leaves a game whose time has already run out as it ended", async () => {
    const { stuckHintShownWithMsLeft, stuckHint, ...game } = await startGame();
    vi.setSystemTime(game.endsAt + 5_000);
    expect((await endEarly(game)).body).toEqual(game);
  });

  it("is refused for a token the server didn't sign", async () => {
    expect((await endEarly({ token: "not-a-token" })).status).toBe(400);
  });
});

describe("a report", () => {
  const reportsOf = reviews;

  it("is refused while the game is being played: reports are made in the reveal", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    expect(await report(game, receipt)).toEqual({ status: 409, body: { error: "That game is still being played." } });
    expect(await reportsOf()).toEqual([]);
  });

  it("on an entry that didn't count says it should, on an entity named that it shouldn't, queued under the game's initials per text", async () => {
    const game = await startGame();
    const receipts = [await receiptFor(game, "Red Panda"), await receiptFor(game, "red  panda"), await receiptFor(game, "Robert Plant")];
    vi.setSystemTime(game.endsAt);
    for (const receipt of receipts) expect(await report(game, receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([
      { reason: "should_count", initials: INITIALS, entry: "red panda", entity_id: null, occurrences: 2 },
      { reason: "should_not_count", initials: INITIALS, entry: "robert plant", entity_id: entityIds["Robert Plant"], occurrences: 1 },
    ]);
  });

  it("is taken for an hour after the game ends, and refused from then on", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    vi.setSystemTime(game.endsAt + HOUR_MS - 1);
    expect((await report(game, receipt)).status).toBe(200);
    vi.setSystemTime(game.endsAt + HOUR_MS);
    expect(await report(game, receipt)).toEqual({ status: 409, body: { error: "Reports on that game are closed." } });
    expect(await reportsOf()).toEqual([{ reason: "should_count", initials: INITIALS, entry: "red panda", entity_id: null, occurrences: 1 }]);
  });

  it("is taken only in the game its receipt came from, not in another under the same initials", async () => {
    const first = await startGame();
    const receipt = await receiptFor(first, "Red Panda");
    const second = await startGame();
    vi.setSystemTime(second.endsAt);
    expect(await report(second, receipt)).toEqual({ status: 400, body: { error: "That entry can't be reported." } });
    expect(await report(first, receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([{ reason: "should_count", initials: INITIALS, entry: "red panda", entity_id: null, occurrences: 1 }]);
  });

  it("carries a receipt the server gave for an entry under the game's initials, unchanged", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    vi.setSystemTime(game.endsAt);
    const refused = { status: 400, body: { error: "That entry can't be reported." } };
    expect(await report(game, alterToken(receipt, { text: "Something Else" }))).toEqual(refused);
    expect(await report(game, alterToken(receipt, { kind: "should_not_count" }))).toEqual(refused);
    expect(await report(game, await signJson("another-secret", { initials: INITIALS, text: "Red Panda", kind: "should_count" }, "entry-receipt"))).toEqual(refused);
    expect(await report(game, game.token)).toEqual(refused);
    const otherInitials = await signJson(SECRET, { initials: "RB", text: "Red Panda", kind: "should_count" }, "entry-receipt");
    expect(await report(game, otherInitials)).toEqual(refused);
    expect(await post("/api/solo/reports", { token: game.token, kind: "should_count", text: "Red Panda" })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect(await reportsOf()).toEqual([]);
  });

  it("can't be made on an entity named again, or on a correction", async () => {
    const game = await startGame();
    expect((await enter(game, "Robert Plant", [entityIds["Robert Plant"]!])).body).not.toHaveProperty("receipt");
    expect((await enter(game, "Robert Patinson")).body).not.toHaveProperty("receipt");
  });
});

// retry: the limiter counts in fixed windows, so a run that crosses into the next one sees a fresh budget.
describe("the rate limit", { retry: 1 }, () => {
  it("holds an account's entries to the play budget, with its other Solo requests counted apart", async () => {
    const { token } = await makePlayer("Soloist");
    const game = await startGame();
    const send = () => post("/api/solo/entries", { token: game.token, text: "Robert Plant", foundEntityIds: [] }, { token });
    for (let sent = 0; sent < BUDGETS.PLAY_LIMITER.limit; sent++) expect((await send()).status).toBe(200);
    expect(await send()).toEqual({ status: 429, body: { error: "Too many requests. Take a breath and try again in a minute." } });
    expect((await post("/api/solo/games", { durationMs: MINUTE, levels: DIFFICULTY_LEVELS }, { token })).status).toBe(200);
  });
});

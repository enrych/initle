// Solo practice (#194), through its endpoints: the server keeps nothing of a game, so everything it enforces (the
// initials, the clock, a name counting once) rides on the signed token and the request.
import { ENTRY_MAX_LENGTH, HOUR_MS, type SoloGame, b64url, fromB64url, fromUtf8, signJson, utf8 } from "@initle/core";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import worker from "../src/index";
import { rebuildPlayableInitialsIfAsked } from "../src/names/playable-initials";
import { NO_INITIALS_YET } from "../src/names/initials-draw";
import { BUDGETS } from "../src/platform/rate-limits";
import { addName, db, makePlayer } from "./helpers";

const SECRET = "test-solo-secret";
const soloEnv = { ...env, PROGRESS_SECRET: SECRET } as Env;
const START = Date.parse("2026-12-27T10:00:00.000Z");
const MINUTE = 60_000;
const INITIALS = "RP";
/** Under RP, most famous first. The reveal lists 10 names, so one of the 12 is left out of it. */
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
const FIRST_WIKIDATA_ID = 3_000_000_000;

let nameIds: Record<string, number> = {};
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

async function startGame(durationMs = MINUTE, options: { env?: Env } = {}): Promise<SoloGame> {
  const started = await post("/api/solo/games", { durationMs }, options);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  return started.body;
}

const enter = (game: Pick<SoloGame, "token">, text: string, foundNameIds: number[] = []) => post("/api/solo/entries", { token: game.token, text, foundNameIds });
const reveal = (game: Pick<SoloGame, "token">, foundNameIds: number[] = []) => post("/api/solo/reveal", { token: game.token, foundNameIds });
const report = (game: Pick<SoloGame, "token">, receipt: string) => post("/api/solo/reports", { token: game.token, receipt });

/** The receipt an entry is answered with: what a report on it must carry. */
async function receiptFor(game: Pick<SoloGame, "token">, text: string): Promise<string> {
  const entered = await enter(game, text);
  expect(entered.body.receipt, JSON.stringify(entered.body)).toEqual(expect.any(String));
  return entered.body.receipt;
}

const reviews = async () =>
  (await db.prepare("SELECT kind, initials, text, count FROM entry_reviews ORDER BY kind, text").all<{ kind: string; initials: string; text: string; count: number }>()).results;

/** The same token with one of its signed values changed, its signature left as it was. */
function alterToken(token: string, change: Record<string, unknown>): string {
  const [body, mac] = token.split(".") as [string, string];
  const game = JSON.parse(fromUtf8(fromB64url(body)));
  return `${b64url(utf8(JSON.stringify({ ...game, ...change })))}.${mac}`;
}

/** Makes INITIALS the only playable initials: the settings ask for as many well-known names as NAMES has, and a rebuild. */
async function buildPlayableInitials() {
  await db.prepare("UPDATE name_settings SET well_known_fame = 1, min_well_known = ?, playable_rebuilt_at = NULL").bind(NAMES.length).run();
  await rebuildPlayableInitialsIfAsked(db, START);
}

beforeAll(async () => {
  for (const [rank, name] of NAMES.entries()) nameIds[name] = await addName(FIRST_WIKIDATA_ID + rank, name, (NAMES.length - rank) * 1000);
  await buildPlayableInitials();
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
    expect(game).toEqual({ token: expect.any(String), initials: INITIALS, startedAt: START, endsAt: START + 90_000 });
  });

  it("takes a length on offer and nothing else", async () => {
    expect(await post("/api/solo/games", { durationMs: 45_000 })).toEqual({ status: 400, body: { error: "Pick 60, 90, 120 seconds." } });
    expect(await post("/api/solo/games", { durationMs: MINUTE, initials: "ZZ" })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect(await post("/api/solo/games", null)).toEqual({ status: 400, body: { error: "Bad request." } });
  });

  it("fails closed when the Worker has no secret to sign the game with", async () => {
    const started = await post("/api/solo/games", { durationMs: MINUTE }, { env });
    expect(started).toEqual({ status: 503, body: { error: "Solo is unavailable right now. Try again soon." } });
  });

  it("says so, and starts nothing, while no initials are playable yet", async () => {
    await db.prepare("DELETE FROM playable_initials").run();
    onTestFinished(buildPlayableInitials);
    const started = await post("/api/solo/games", { durationMs: MINUTE });
    expect(started).toEqual({ status: 503, body: { error: NO_INITIALS_YET } });
  });

  it("never gets a Daily's initials, today's or one scheduled, so its reveal can't show a Daily's names early", async () => {
    onTestFinished(async () => void (await db.prepare("DELETE FROM dailies").run()));
    const noInitials = { status: 503, body: { error: NO_INITIALS_YET } };
    for (const dailyDate of ["2026-12-27", "2027-01-03"]) {
      await db.prepare("DELETE FROM dailies").run();
      await db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, ?)").bind(dailyDate, INITIALS).run();
      expect(await post("/api/solo/games", { durationMs: MINUTE }), dailyDate).toEqual(noInitials);
    }
    await db.prepare("DELETE FROM dailies").run();
    await db.prepare("INSERT INTO dailies (daily_date, initials) VALUES ('2026-12-25', ?)").bind(INITIALS).run();
    expect((await startGame()).initials).toBe(INITIALS);
  });

  it("runs faster on a test Worker, by its time scale", async () => {
    const game = await startGame(MINUTE, { env: { ...soloEnv, TEST_TIME_SCALE: "5" } });
    expect(game.endsAt).toBe(START + 12_000);
  });
});

describe("an entry", () => {
  it("that is a name for the initials is accepted, however it is typed, and never queued for review", async () => {
    const game = await startGame();
    const pattinson = { result: "accepted", nameId: nameIds["Robert Pattinson"], name: "Robert Pattinson", spelling: "Robert Pattinson", receipt: expect.any(String) };
    expect(await enter(game, "Robert Pattinson")).toEqual({ status: 200, body: pattinson });
    expect(await enter(game, "  robert   pattinson ")).toEqual({ status: 200, body: pattinson });
    expect(await reviews()).toEqual([]);
  });

  it("counts once: a name the player already has is answered as already found", async () => {
    const game = await startGame();
    const plant = nameIds["Robert Plant"]!;
    const again = await enter(game, "robert plant", [nameIds["Robert Pattinson"]!, plant]);
    expect(again).toEqual({ status: 200, body: { result: "already_found", nameId: plant, name: "Robert Plant", spelling: "Robert Plant" } });
  });

  it("that is misspelt is offered its correction, credited only when the corrected name is sent, and queued as corrected", async () => {
    const game = await startGame();
    expect(await enter(game, "Robert Patinson")).toEqual({ status: 200, body: { result: "corrected", name: "Robert Pattinson" } });
    expect(await enter(game, "Robert Pattinson")).toEqual({ status: 200, body: { result: "accepted", nameId: nameIds["Robert Pattinson"], name: "Robert Pattinson", spelling: "Robert Pattinson", receipt: expect.any(String) } });
    expect(await reviews()).toEqual([{ kind: "corrected", initials: INITIALS, text: "robert patinson", count: 1 }]);
  });

  it("that is no name for the initials is not counted, and queued once with a count", async () => {
    const game = await startGame();
    expect(await enter(game, "Red Panda")).toEqual({ status: 200, body: { result: "not_counted", receipt: expect.any(String) } });
    expect(await enter(game, "red panda")).toEqual({ status: 200, body: { result: "not_counted", receipt: expect.any(String) } });
    expect(await reviews()).toEqual([{ kind: "not_counted", initials: INITIALS, text: "red panda", count: 2 }]);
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

  it("is a bounded text with the game's token and the names found, and nothing else", async () => {
    const game = await startGame();
    const tooLong = { status: 400, body: { error: `Type a name of up to ${ENTRY_MAX_LENGTH} characters.` } };
    expect(await enter(game, "x".repeat(ENTRY_MAX_LENGTH + 1))).toEqual(tooLong);
    expect(await enter(game, "   ")).toEqual(tooLong);
    const badRequest = { status: 400, body: { error: "Bad request." } };
    expect(await post("/api/solo/entries", { token: game.token, text: "Robert Plant" })).toEqual(badRequest);
    expect(await post("/api/solo/entries", { token: game.token, text: "Robert Plant", foundNameIds: ["1"] })).toEqual(badRequest);
    expect(await post("/api/solo/entries", { token: game.token, text: "Robert Plant", foundNameIds: [], initials: "RP" })).toEqual(badRequest);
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
    expect((await reviews()).filter((review) => review.kind === "should_count")).toEqual([]);
  });

  it("is refused when the server didn't sign it as a Solo game", async () => {
    const game = { initials: INITIALS, startedAt: START, endsAt: START + MINUTE };
    expect(await enter({ token: "not-a-token" }, "Robert Plant")).toEqual(refused);
    expect(await enter({ token: await signJson("another-secret", game, "solo-game") }, "Robert Plant")).toEqual(refused);
    expect(await enter({ token: await signJson(SECRET, game, "google-state") }, "Robert Plant")).toEqual(refused);
  });
});

describe("the reveal", () => {
  it("is refused while the game is being played, so a name it lists can't still be typed", async () => {
    const game = await startGame();
    vi.setSystemTime(game.endsAt - 1);
    expect(await reveal(game)).toEqual({ status: 409, body: { error: "That game is still being played." } });
  });

  it("lists the best-known names the player missed, most famous first", async () => {
    const game = await startGame();
    vi.setSystemTime(game.endsAt);
    const found = ["Robert Pattinson", "Ricky Ponting"];
    const revealed = await reveal(game, found.map((name) => nameIds[name]!));
    const missed = NAMES.filter((name) => !found.includes(name)).slice(0, 10);
    expect(revealed).toEqual({ status: 200, body: { missed: missed.map((name) => ({ nameId: nameIds[name], name, spelling: name })) } });
  });
});

describe("a report", () => {
  const reportsOf = async () => (await reviews()).filter((review) => review.kind.startsWith("should"));

  it("is refused while the game is being played: reports are made in the reveal", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    expect(await report(game, receipt)).toEqual({ status: 409, body: { error: "That game is still being played." } });
    expect(await reportsOf()).toEqual([]);
  });

  it("on an entry that didn't count says it should, on a name found that it shouldn't, queued under the game's initials per text", async () => {
    const game = await startGame();
    const receipts = [await receiptFor(game, "Red Panda"), await receiptFor(game, "red  panda"), await receiptFor(game, "Robert Plant")];
    vi.setSystemTime(game.endsAt);
    for (const receipt of receipts) expect(await report(game, receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([
      { kind: "should_count", initials: INITIALS, text: "red panda", count: 2 },
      { kind: "should_not_count", initials: INITIALS, text: "robert plant", count: 1 },
    ]);
  });

  it("is taken for an hour after the game ends, and refused from then on", async () => {
    const game = await startGame();
    const receipt = await receiptFor(game, "Red Panda");
    vi.setSystemTime(game.endsAt + HOUR_MS - 1);
    expect((await report(game, receipt)).status).toBe(200);
    vi.setSystemTime(game.endsAt + HOUR_MS);
    expect(await report(game, receipt)).toEqual({ status: 409, body: { error: "Reports on that game are closed." } });
    expect(await reportsOf()).toEqual([{ kind: "should_count", initials: INITIALS, text: "red panda", count: 1 }]);
  });

  it("is taken only in the game its receipt came from, not in another under the same initials", async () => {
    const first = await startGame();
    const receipt = await receiptFor(first, "Red Panda");
    const second = await startGame();
    vi.setSystemTime(second.endsAt);
    expect(await report(second, receipt)).toEqual({ status: 400, body: { error: "That entry can't be reported." } });
    expect(await report(first, receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([{ kind: "should_count", initials: INITIALS, text: "red panda", count: 1 }]);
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

  it("can't be made on a name found again, or on a correction", async () => {
    const game = await startGame();
    expect((await enter(game, "Robert Plant", [nameIds["Robert Plant"]!])).body).not.toHaveProperty("receipt");
    expect((await enter(game, "Robert Patinson")).body).not.toHaveProperty("receipt");
  });
});

// retry: the limiter counts in fixed windows, so a run that crosses into the next one sees a fresh budget.
describe("the rate limit", { retry: 1 }, () => {
  it("holds an account's entries to the play budget, with its other Solo requests counted apart", async () => {
    const { token } = await makePlayer("Soloist");
    const game = await startGame();
    const send = () => post("/api/solo/entries", { token: game.token, text: "Robert Plant", foundNameIds: [] }, { token });
    for (let sent = 0; sent < BUDGETS.PLAY_LIMITER.limit; sent++) expect((await send()).status).toBe(200);
    expect(await send()).toEqual({ status: 429, body: { error: "Too many requests. Take a breath and try again in a minute." } });
    expect((await post("/api/solo/games", { durationMs: MINUTE }, { token })).status).toBe(200);
  });
});

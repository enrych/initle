// The Daily (#192), through its endpoints: one attempt per player per date on the same initials for everyone, a clock
// the server keeps (entries count by when it received them), each name once, and an end that counts the date for the
// streak once, whatever was found.
import { DAILY_LENGTH_MS, type DailyResult, type DailyToday, HOUR_MS, dateDay, dayDate, sha256Hex, signJson } from "@initle/core";
import { database } from "@initle/db/d1";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { linkTokenHash } from "../src/auth/sign-in";
import { forgetBoards } from "../src/daily/boards";
import { startDailyGame } from "../src/daily/daily";
import { DAILY_GAMES } from "../src/daily/games-repo";
import { validZone } from "../src/platform/time-zones";
import worker from "../src/index";
import { addName, count, countingDb, db, makePlayer, newToken, setStreak } from "./helpers";

const SECRET = "test-daily-secret";
const dailyEnv = { ...env, PROGRESS_SECRET: SECRET } as Env;
/** 10:00 UTC: the same date from UTC-10 to UTC+13. */
const START = Date.parse("2027-03-10T10:00:00.000Z");
const TODAY = dateDay("2027-03-10");
const INITIALS = "BB";
/** Under BB, most famous first: the reveal lists at most 10 missed. */
const NAMES = ["Breaking Bad", "Bad Bunny", "Bugs Bunny", "Big Ben", "Boba Brown", "Bjorn Borg", "Brigitte Bardot", "Bilbo Baggins", "Bruce Banner", "Big Brother", "Blue Bell", "Baby Boom"];
/** Other names some of NAMES go by, as the index keeps them. */
const ALTERNATE_NAMES: Record<string, string[]> = { "Bruce Banner": ["Bob Banner"] };
const FIRST_WIKIDATA_ID = 4_000_000_000;
const SECOND = 1_000;

let nameIds: Record<string, number> = {};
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
const finish = (as: Call, day = TODAY) => call("POST", "/api/daily/results", as, { day });
const report = (as: Call, receipt: string, day = TODAY) => call("POST", "/api/daily/reports", as, { day, receipt });

async function started(as: Call): Promise<Extract<DailyToday, { status: "playing" }>> {
  const res = await start(as);
  expect(res.body.status, JSON.stringify(res.body)).toBe("playing");
  return res.body;
}

async function finished(as: Call, day = TODAY): Promise<DailyResult> {
  const res = await finish(as, day);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

const endsAt = (startedAt: number) => startedAt + DAILY_LENGTH_MS;
const found = (...names: string[]) => names.map((name) => ({ nameId: nameIds[name], name, spelling: name, receipt: expect.any(String) }));
const playerRow = async (id: number) =>
  (await db.prepare("SELECT cur_streak, best_streak, last_played_date FROM players WHERE id = ?").bind(id).first<{ cur_streak: number; best_streak: number; last_played_date: string | null }>())!;
const gameRow = async (id: number, date = dayDate(TODAY)) => db.prepare("SELECT started_at, ended_at, names_found FROM daily_games WHERE player_id = ? AND daily_date = ?").bind(id, date).first();

async function newPlayer(name = "Daily player") {
  const { player, token } = await makePlayer(name);
  return { player, as: { token } };
}

async function scheduleDaily(day: number, initials = INITIALS) {
  await db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(dayDate(day), initials).run();
}

beforeAll(async () => {
  for (const [rank, name] of NAMES.entries()) nameIds[name] = await addName(FIRST_WIKIDATA_ID + rank, name, (NAMES.length - rank) * 1000, ALTERNATE_NAMES[name]);
  for (let day = TODAY - 3; day <= TODAY + 2; day++) await scheduleDaily(day);
  // Every name here is well known: corrections and the reveal's misses use only those.
  await db.prepare("UPDATE name_settings SET well_known_fame = 1").run();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(async () => {
  vi.useRealTimers();
  await db.prepare("DELETE FROM entry_reviews").run();
});

describe("before a game", () => {
  it("says the Daily isn't ready, and starts nothing, on a date with no initials picked", async () => {
    const { player, as } = await newPlayer();
    vi.setSystemTime(Date.parse("2027-04-20T10:00:00Z"));
    const notReady = { status: 200, body: { status: "not_ready", day: dateDay("2027-04-20") } };
    expect(await today(as)).toEqual(notReady);
    expect(await start(as)).toEqual(notReady);
    expect(await count("daily_games", "player_id = ?", player.id)).toBe(0);
  });

  it("shows today's Daily as not started, without its initials", async () => {
    const { as } = await newPlayer();
    expect(await today(as)).toEqual({ status: 200, body: { status: "not_started", day: TODAY } });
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
        body: { status: "playing", game: { day: TODAY, initials: INITIALS, startedAt: START, endsAt: endsAt(START), found: [] }, serverNow: START },
      });
    }
  });

  it("starts the clock once the Daily is read, as Solo's starts once its initials are drawn: the server's reads aren't the player's time", async () => {
    const { player } = await makePlayer();
    const readingTakes2s = {
      prepare: (query: string) => db.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        const results = await db.batch(statements);
        vi.setSystemTime(Date.now() + 2 * SECOND);
        return results;
      },
    } as unknown as D1Database;
    const todays = { player, zones: { time_zone: null, pending_time_zone: null, pending_time_zone_asked_on: null }, today: TODAY };
    const today = await startDailyGame({ ...dailyEnv, DB: readingTakes2s }, todays, START);
    expect(today).toMatchObject({ status: "playing", game: { startedAt: START + 2 * SECOND, endsAt: endsAt(START + 2 * SECOND) } });
  });

  it("is one attempt: started again, or after a reload, it resumes the same game without restarting the clock", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Breaking Bad");
    vi.setSystemTime(START + 30 * SECOND);
    const resumed = { status: "playing", game: { day: TODAY, initials: INITIALS, startedAt: START, endsAt: endsAt(START), found: found("Breaking Bad") }, serverNow: START + 30 * SECOND };
    expect((await start(as)).body).toEqual(resumed);
    expect((await today(as)).body).toEqual(resumed);
    expect(await gameRow(player.id)).toEqual({ started_at: START, ended_at: null, names_found: null });
  });

  it("answers an ended game with its result, never a new game", async () => {
    const { as } = await newPlayer();
    await started(as);
    await enter(as, "Bugs Bunny");
    vi.setSystemTime(endsAt(START));
    const result = await finished(as);
    vi.setSystemTime(endsAt(START) + HOUR_MS);
    expect((await start(as)).body).toEqual({ status: "ended", result });
    expect((await enter(as, "Big Ben")).body).toEqual({ result: "too_late" });
  });
});

describe("an entry", () => {
  it("credits a name once, however it is typed: again it is already found", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    expect(await enter(as, "Breaking Bad")).toEqual({ status: 200, body: { result: "accepted", nameId: nameIds["Breaking Bad"], name: "Breaking Bad", spelling: "Breaking Bad", receipt: expect.any(String) } });
    expect(await enter(as, "  breaking   BAD ")).toEqual({ status: 200, body: { result: "already_found", nameId: nameIds["Breaking Bad"], name: "Breaking Bad", spelling: "Breaking Bad" } });
    expect(await count("daily_finds", "player_id = ?", player.id)).toBe(1);
  });

  it("that is misspelt is offered its correction, and credited when the name is sent", async () => {
    const { as } = await newPlayer();
    await started(as);
    expect((await enter(as, "Braking Bad")).body).toEqual({ result: "corrected", name: "Breaking Bad" });
    expect((await enter(as, "Breaking Bad")).body.result).toBe("accepted");
  });

  it("that is no name for the initials is not counted, with a receipt to report it", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    expect((await enter(as, "Blue Banana")).body).toEqual({ result: "not_counted", receipt: expect.any(String) });
    expect(await count("daily_finds", "player_id = ?", player.id)).toBe(0);
  });

  it("counts until the game's time runs out, by when the server received it", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    vi.setSystemTime(endsAt(START) - 1);
    expect((await enter(as, "Bad Bunny")).body.result).toBe("accepted");
    vi.setSystemTime(endsAt(START));
    expect((await enter(as, "Big Ben")).body).toEqual({ result: "too_late" });
    expect(await count("daily_finds", "player_id = ?", player.id)).toBe(1);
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

describe("the end", () => {
  it("asked a moment early (the page's clock ran out first), closes the game: nothing more counts, so the reveal lists nothing that could", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Big Ben");
    vi.setSystemTime(endsAt(START) - SECOND);
    expect(await finished(as)).toMatchObject({ found: found("Big Ben"), streak: 1 });
    expect((await enter(as, "Bad Bunny")).body).toEqual({ result: "too_late" });
    expect(await gameRow(player.id)).toEqual({ started_at: START, ended_at: endsAt(START) - SECOND, names_found: 1 });
    expect(await report(as, (await today(as)).body.result.found[0].receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await finish({ token: newToken() })).toEqual({ status: 404, body: { error: "That Daily isn't started." } });
  });

  it("reveals the names found, the best-known ones missed, and the streak", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Bugs Bunny");
    vi.setSystemTime(START + SECOND);
    await enter(as, "Breaking Bad");
    vi.setSystemTime(endsAt(START));
    const missed = NAMES.filter((name) => name !== "Bugs Bunny" && name !== "Breaking Bad").slice(0, 10).map((name) => ({ nameId: nameIds[name], name, spelling: name }));
    expect(await finished(as)).toEqual({ day: TODAY, initials: INITIALS, found: found("Bugs Bunny", "Breaking Bad"), missed, streak: 1, best: 1 });
    expect(await gameRow(player.id)).toEqual({ started_at: START, ended_at: endsAt(START), names_found: 2 });
  });

  it("keeps the streak with nothing found, and carries an existing streak on", async () => {
    const { player, as } = await newPlayer();
    await setStreak(player.id, 6, 9, TODAY - 1);
    await started(as);
    vi.setSystemTime(endsAt(START));
    expect(await finished(as)).toMatchObject({ found: [], streak: 7, best: 9 });
    expect(await playerRow(player.id)).toEqual({ cur_streak: 7, best_streak: 9, last_played_date: dayDate(TODAY) });
    expect(await gameRow(player.id)).toMatchObject({ names_found: 0 });
  });

  it("races no entry: a find credited after the game ended (an entry checked as it ended) is not kept, so the count stays true", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Big Ben");
    vi.setSystemTime(START + 10 * SECOND);
    await finished(as);
    const key = { playerId: player.id, day: TODAY };
    expect(await DAILY_GAMES.addFind(database(db), key, { nameId: nameIds["Bad Bunny"]!, text: "Bad Bunny" }, START + 5 * SECOND)).toEqual([]);
    expect(await gameRow(player.id)).toMatchObject({ names_found: 1 });
    expect(await count("daily_finds", "player_id = ?", player.id)).toBe(1);
  });

  it("happens once: ended again, the game and the streak stay as they were, and the result is the same", async () => {
    const { player, as } = await newPlayer();
    await setStreak(player.id, 2, 2, TODAY - 1);
    await started(as);
    await enter(as, "Big Ben");
    vi.setSystemTime(endsAt(START));
    const first = await finished(as);
    vi.setSystemTime(endsAt(START) + 5 * SECOND);
    expect(await finished(as)).toEqual(first);
    expect(await gameRow(player.id)).toEqual({ started_at: START, ended_at: endsAt(START), names_found: 1 });
    expect(await playerRow(player.id)).toEqual({ cur_streak: 3, best_streak: 3, last_played_date: dayDate(TODAY) });
  });

  it("is what another device of the player sees: the same result and streak", async () => {
    const { player, as } = await newPlayer();
    await started(as);
    await enter(as, "Bad Bunny");
    vi.setSystemTime(endsAt(START));
    const result = await finished(as);
    const secondDevice = newToken();
    await linkTokenHash(db, await sha256Hex(secondDevice), player.id);
    expect((await today({ token: secondDevice })).body).toEqual({ status: "ended", result });
    const me = (await call("GET", "/api/me", { token: secondDevice })).body;
    expect(me).toMatchObject({ streak: 1, lastPlayedDay: TODAY });
  });
});

describe("dates", () => {
  it("are the player's own: a game started before local midnight keeps its date, its entries and its streak day after it", async () => {
    const zone = "Asia/Kolkata";
    const { player, as } = await newPlayer();
    const as_ = { ...as, zone };
    // 23:59:30 IST on the 10th is 18:29:30 UTC.
    const beforeMidnight = Date.parse("2027-03-10T18:29:30Z");
    vi.setSystemTime(beforeMidnight);
    expect((await started(as_)).game).toMatchObject({ day: TODAY, startedAt: beforeMidnight });
    vi.setSystemTime(beforeMidnight + 40 * SECOND);
    expect((await today(as_)).body).toEqual({ status: "not_started", day: TODAY + 1 });
    expect((await enter(as_, "Big Ben")).body.result).toBe("accepted");
    vi.setSystemTime(endsAt(beforeMidnight));
    expect(await finished(as_)).toMatchObject({ day: TODAY, found: found("Big Ben"), streak: 1 });
    expect(await playerRow(player.id)).toMatchObject({ cur_streak: 1, last_played_date: dayDate(TODAY) });
  });

  it("ahead of UTC, the next date's Daily is today's", async () => {
    const { as } = await newPlayer();
    expect((await today({ ...as, zone: "Pacific/Kiritimati" })).body).toEqual({ status: "not_started", day: TODAY + 1 });
    expect((await today({ ...as, zone: "Pacific/Honolulu" })).body).toEqual({ status: "not_started", day: TODAY });
  });

  it("follow the player's stored zone: a zone sent after a game can't open yesterday's or tomorrow's Daily that day", async () => {
    const { player, as } = await newPlayer();
    await started({ ...as, zone: "UTC" });
    vi.setSystemTime(endsAt(START));
    await finished({ ...as, zone: "UTC" });
    // 10:01 UTC on the 10th is 22:01 on the 9th in Etc/GMT+12, 00:01 on the 11th in Etc/GMT-14.
    for (const zone of ["Etc/GMT+12", "Etc/GMT-14"]) {
      expect((await today({ ...as, zone })).body).toMatchObject({ status: "ended", result: { day: TODAY } });
      expect((await start({ ...as, zone })).body).toMatchObject({ status: "ended", result: { day: TODAY } });
    }
    expect(await count("daily_games", "player_id = ?", player.id)).toBe(1);
  });

  it("of a traveller (Delhi to New York) come one by one: each played once, in order, none skipped", async () => {
    const { player, as } = await newPlayer();
    const delhi = { ...as, zone: "Asia/Kolkata" };
    const newYork = { ...as, zone: "America/New_York" };
    const play = async (as_: Call, at: number) => {
      vi.setSystemTime(at);
      const game = (await started(as_)).game;
      vi.setSystemTime(endsAt(at));
      await finished(as_, game.day);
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
    expect(await playerRow(player.id)).toMatchObject({ cur_streak: 3, last_played_date: dayDate(TODAY + 2) });
  });

  it("move to a zone asked for only on the next date: until the player's date ends, its Daily stays theirs", async () => {
    const { player, as } = await newPlayer();
    await started({ ...as, zone: "UTC" });
    vi.setSystemTime(endsAt(START));
    await finished({ ...as, zone: "UTC" });
    const inKolkata = { ...as, zone: "Asia/Kolkata" };
    const zonesOf = () => db.prepare("SELECT time_zone, pending_time_zone FROM players WHERE id = ?").bind(player.id).first();
    // 23:00 UTC on the 10th is 04:30 on the 11th in Kolkata: the player's date is still the 10th.
    vi.setSystemTime(Date.parse("2027-03-10T23:00:00Z"));
    expect((await start(inKolkata)).body).toMatchObject({ status: "ended", result: { day: TODAY } });
    expect(await zonesOf()).toEqual({ time_zone: "UTC", pending_time_zone: validZone("Asia/Kolkata") });
    // 00:30 UTC on the 11th: the 10th has ended in both zones.
    vi.setSystemTime(Date.parse("2027-03-11T00:30:00Z"));
    expect((await started(inKolkata)).game.day).toBe(TODAY + 1);
    expect(await zonesOf()).toEqual({ time_zone: validZone("Asia/Kolkata"), pending_time_zone: null });
  });

  it("a game left before its end is ended by the next day's start, and its date counts for the streak", async () => {
    const { player, as } = await newPlayer();
    vi.setSystemTime(START - 24 * HOUR_MS);
    await started(as);
    await enter(as, "Bjorn Borg", TODAY - 1);
    vi.setSystemTime(START);
    await started(as);
    expect(await gameRow(player.id, dayDate(TODAY - 1))).toEqual({ started_at: START - 24 * HOUR_MS, ended_at: START, names_found: 1 });
    vi.setSystemTime(endsAt(START));
    expect(await finished(as)).toMatchObject({ streak: 2, best: 2 });
  });
});

describe("a game left running", () => {
  const runHourly = (at: number) => worker.scheduled({ scheduledTime: at, cron: "0 * * * *", noRetry() {} } as ScheduledController, dailyEnv);

  it("is ended by the hourly job at its clock's end: its date counts for the streak and it reaches the boards", async () => {
    const { player, as } = await newPlayer();
    const still = await newPlayer();
    await started(as);
    await enter(as, "Big Ben");
    vi.setSystemTime(START + 30 * SECOND);
    await started(still.as);
    vi.setSystemTime(endsAt(START) + 10 * SECOND);
    await runHourly(Date.now());
    expect(await gameRow(player.id)).toEqual({ started_at: START, ended_at: endsAt(START), names_found: 1 });
    expect(await playerRow(player.id)).toMatchObject({ cur_streak: 1, last_played_date: dayDate(TODAY) });
    expect(await gameRow(still.player.id)).toMatchObject({ ended_at: null });
    forgetBoards();
    expect((await call("GET", "/api/leaderboard", as)).body.me).toMatchObject({ found: 1 });
    expect((await today(as)).body).toMatchObject({ status: "ended", result: { found: found("Big Ben"), streak: 1 } });
  });
});

describe("a report", () => {
  const reportsOf = async () =>
    (await db.prepare("SELECT kind, initials, text, count FROM entry_reviews WHERE kind LIKE 'should%' ORDER BY kind, text").all<{ kind: string; initials: string; text: string; count: number }>()).results;

  it("from the reveal queues a name found as one that shouldn't count, an entry not counted as one that should", async () => {
    const { as } = await newPlayer();
    await started(as);
    const notCounted = (await enter(as, "Blue Banana")).body.receipt;
    expect(await report(as, notCounted)).toEqual({ status: 409, body: { error: "That game is still being played." } });
    await enter(as, "Big Brother");
    vi.setSystemTime(endsAt(START));
    const result = await finished(as);
    for (const receipt of [notCounted, result.found[0]!.receipt]) expect(await report(as, receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([
      { kind: "should_count", initials: INITIALS, text: "blue banana", count: 1 },
      { kind: "should_not_count", initials: INITIALS, text: "big brother", count: 1 },
    ]);
  });

  it("names a name found by the text the player typed, spelt as the alternate name it matched, the same in the answer, the game resumed and its result", async () => {
    const { as } = await newPlayer();
    await started(as);
    const typed = "bob banner";
    const answer = (await enter(as, typed)).body;
    const bobBanner = { nameId: nameIds["Bruce Banner"], name: "Bruce Banner", spelling: "Bob Banner" };
    expect(answer).toEqual({ result: "accepted", ...bobBanner, receipt: expect.any(String) });
    expect((await today(as)).body.game.found).toEqual([{ ...bobBanner, receipt: answer.receipt }]);
    vi.setSystemTime(endsAt(START));
    expect((await finished(as)).found).toEqual([{ ...bobBanner, receipt: answer.receipt }]);
    expect(await report(as, answer.receipt)).toEqual({ status: 200, body: { ok: true } });
    expect(await reportsOf()).toEqual([{ kind: "should_not_count", initials: INITIALS, text: "bob banner", count: 1 }]);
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
    await finished(bob.as);
    expect(await report(bob.as, annsReceipt)).toEqual({ status: 400, body: { error: "That entry can't be reported." } });
    expect(await reportsOf()).toEqual([]);
  });
});

describe("the boards", () => {
  it("show each friend's count of today's Daily once their game ends, and rank the day's finished games", async () => {
    const zoe = await newPlayer("Zoe");
    const max = await newPlayer("Max");
    const hidden = (await makePlayer("Hidden", { hidden: true })).token;
    await call("POST", "/api/friends", zoe.as, { code: max.player.friend_code });
    for (const [as, names] of [[zoe.as, ["Big Ben"]], [max.as, ["Big Ben", "Bad Bunny"]], [{ token: hidden }, ["Big Ben", "Bad Bunny", "Bugs Bunny"]]] as const) {
      await started(as);
      for (const name of names) await enter(as, name);
    }
    const friends = async () => Object.fromEntries((await call("GET", "/api/friends", zoe.as)).body.players.map((row: { name: string; today: number | null }) => [row.name, row.today]));
    expect(await friends()).toEqual({ Zoe: null, Max: null });
    vi.setSystemTime(endsAt(START));
    for (const as of [zoe.as, max.as, { token: hidden }]) await finished(as);
    expect(await friends()).toEqual({ Zoe: 1, Max: 2 });
    forgetBoards();
    const board = (await call("GET", "/api/leaderboard", zoe.as)).body;
    const ranked = board.top.filter((row: { name: string }) => ["Zoe", "Max", "Hidden"].includes(row.name));
    expect(ranked.map((row: { name: string; found: number; me: boolean }) => [row.name, row.found, row.me])).toEqual([
      ["Max", 2, false],
      ["Zoe", 1, true],
    ]);
    expect(board).toMatchObject({ day: TODAY, me: { found: 1 } });
    expect(board.me.rank).toBe(board.top.findIndex((row: { me: boolean }) => row.me) + 1);
  });
});

describe("the write budget", () => {
  it("is a few rows per game: a start, one per name found, and the end with its streak", async () => {
    const { db: counted, trips } = countingDb(db);
    const { player, as } = await newPlayer();
    // A zone stored already, as a player who has opened the app has: storing a first zone writes 4 rows once.
    await db.prepare("UPDATE players SET time_zone = 'UTC' WHERE id = ?").bind(player.id).run();
    const as_ = { ...as, env: { ...dailyEnv, DB: counted } as Env };
    const written = async (step: () => Promise<unknown>) => {
      const before = trips.rowsWritten;
      await step();
      return trips.rowsWritten - before;
    };
    const cost = {
      start: await written(() => start(as_)),
      find: await written(() => enter(as_, "Bruce Banner")),
      foundAgain: await written(() => enter(as_, "Bruce Banner")),
      end: await written(async () => {
        vi.setSystemTime(endsAt(START));
        await finish(as_);
      }),
    };
    // The start: the game's row and its entry among the games running (daily_games_unfinished, for the hourly job).
    // The end: the game's row and its board entry; the player's row with its streak indexes, and the copy of the date
    // the old game's trigger keeps (last_solved_date, until #156 drops it).
    expect(cost).toEqual({ start: 2, find: 1, foundAgain: 0, end: 7 });
  });
});

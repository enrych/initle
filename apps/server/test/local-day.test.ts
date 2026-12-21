// #91 (#82 D16): the Daily resets at the player's local midnight; streaks count consecutive local dates.
import { CONFIG, dateDay, dayDate, dayNumber, localDay } from "@initle/core";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import { daily } from "../src/daily/routes";
import { dailyPuzzle } from "../src/daily/schedule";
import { validZone, ZONE_HEADER } from "../src/platform/time-zones";
import { addFriend } from "../src/players/friends";
import { TOKEN_HEADER } from "../src/players/player";
import { publicProfile } from "../src/players/players";
import { players } from "../src/players/routes";
import { dailyItem, db, makePlayer } from "./helpers";

const testEnv = { ...env, PROGRESS_SECRET: "test-progress-secret" } as Env;

async function call(app: { request: typeof daily.request }, path: string, init: { body?: unknown; token?: string; zone?: string } = {}) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.token) headers[TOKEN_HEADER] = init.token;
  if (init.zone) headers[ZONE_HEADER] = init.zone;
  const res = await app.request(path, init.body ? { method: "POST", headers, body: JSON.stringify(init.body) } : { headers }, testEnv, ctx);
  await Promise.allSettled(pending);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}
const zoneOf = async (id: number) => (await db.prepare("SELECT time_zone FROM players WHERE id = ?").bind(id).first<{ time_zone: string | null }>())!.time_zone;

afterEach(() => {
  vi.useRealTimers();
});

describe("the player's today", () => {
  it("is their local date: the zone the page sends, else the one stored, else UTC", async () => {
    const now = Date.now();
    const { player, token } = await makePlayer();
    // Near a zone's midnight the day could tick over mid-test: compare with what the zone says around the call.
    const expectDay = async (zone: string | undefined, expected: (t: number) => number) => {
      const before = expected(Date.now());
      const { body } = await call(daily, "/api/daily", { token, zone });
      expect([before, expected(Date.now())]).toContain(body.today);
    };
    await expectDay(undefined, () => dayNumber(Date.now()));
    await expectDay("Mars/Olympus", () => dayNumber(Date.now()));
    expect(await zoneOf(player.id)).toBeNull();
    await expectDay("Pacific/Kiritimati", (t) => localDay("Pacific/Kiritimati", t));
    expect(await zoneOf(player.id)).toBe("Pacific/Kiritimati");
    // No zone sent (an old page, a script): the stored one.
    await expectDay(undefined, (t) => localDay("Pacific/Kiritimati", t));
    await expectDay("Etc/GMT+12", (t) => localDay("Etc/GMT+12", t));
    expect(await zoneOf(player.id)).toBe("Etc/GMT+12");
    expect(Math.abs(localDay("Pacific/Kiritimati", now) - dayNumber(now))).toBeLessThanOrEqual(1);
  });

  it("stores only zones the runtime knows, an old alias as its canonical name", async () => {
    // Both names of India's zone are stored as the one this runtime lists (ICU's: still "Asia/Calcutta").
    expect(validZone("Asia/Kolkata")).toMatch(/^Asia\/(Kolkata|Calcutta)$/);
    expect(validZone("Asia/Calcutta")).toBe(validZone("Asia/Kolkata"));
    expect(validZone("UTC")).toBe("UTC");
    expect(validZone("Etc/GMT+12")).toBe("Etc/GMT+12");
    for (const bad of ["", "Mars/Olympus", "../etc/passwd", "x".repeat(65), 5, null]) expect(validZone(bad)).toBeNull();
    // GET /api/me stores it too (the app calls it on open).
    const { player, token } = await makePlayer();
    await call(players, "/api/me", { token, zone: "America/Sao_Paulo" });
    expect(await zoneOf(player.id)).toBe("America/Sao_Paulo");
  });

  it("refuses a date more than a day from UTC's, and a date past the player's own today", async () => {
    const { token } = await makePlayer();
    const utc = dayNumber(Date.now());
    const far = await call(daily, "/api/daily/guess", { token, zone: "Pacific/Kiritimati", body: { day: utc + 2, guess: "qqq zzz", made: 0 } });
    expect(far.status).toBe(400);
    // UTC-12 is never ahead of UTC: its tomorrow isn't out.
    const early = await call(daily, "/api/daily/guess", { token, zone: "Etc/GMT+12", body: { day: localDay("Etc/GMT+12") + 1, guess: "qqq zzz", made: 0 } });
    expect(early.status).toBe(400);
    // The player's own today is played as today's game (kept by the server).
    const mine = localDay("Pacific/Kiritimati");
    const ok = await call(daily, "/api/daily/guess", { token, zone: "Pacific/Kiritimati", body: { day: mine, guess: "qqq zzz", made: 0 } });
    expect(ok).toMatchObject({ status: 200, body: { counted: true, stage: 1 } });
    // An archive page can't ask for a day after the player's today either: it gets today.
    expect((await call(daily, `/api/daily?day=${utc + 2}`, { token, zone: "Pacific/Kiritimati" })).body.day).toBe(localDay("Pacific/Kiritimati"));
  });
});

/** Solve the Daily of the player's today at the instant `iso`, in `zone`. Returns the player's streak after. */
async function solveAt(iso: string, zone: string, token: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(iso));
  const day = localDay(zone, Date.now());
  const { item } = await dailyPuzzle(db, dayDate(day));
  const res = await call(daily, "/api/daily/guess", { token, zone, body: { day, guess: item.text, made: 0 } });
  expect(res.body).toMatchObject({ done: true, solved: true, counted: true });
  const me = await call(players, "/api/me", { token, zone });
  vi.useRealTimers();
  return { day, streak: me.body.streak as number };
}

/** Fail the Daily of the player's today at `iso`. */
async function failAt(iso: string, zone: string, token: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(iso));
  const day = localDay(zone, Date.now());
  for (let made = 0; made < CONFIG.STAGES; made++) await call(daily, "/api/daily/guess", { token, zone, body: { day, guess: "qqq zzz", made } });
  vi.useRealTimers();
}

describe("streaks count consecutive local dates", () => {
  it("India: the puzzle changes at midnight IST (18:30 UTC), not 05:30", async () => {
    const { token } = await makePlayer();
    // 00:30 IST on 2027-02-11 (still 2027-02-10 in UTC), then 23:30 IST the same local day is taken: next is the 12th.
    expect(await solveAt("2027-02-10T19:00:00Z", "Asia/Kolkata", token)).toEqual({ day: dateDay("2027-02-11"), streak: 1 });
    expect(await solveAt("2027-02-11T19:00:00Z", "Asia/Kolkata", token)).toEqual({ day: dateDay("2027-02-12"), streak: 2 });
  });

  it("Los Angeles: two local days two hours apart (23:00 and 01:00) make a streak of 2", async () => {
    const { token } = await makePlayer();
    expect(await solveAt("2027-02-21T07:00:00Z", "America/Los_Angeles", token)).toEqual({ day: dateDay("2027-02-20"), streak: 1 });
    expect(await solveAt("2027-02-21T09:00:00Z", "America/Los_Angeles", token)).toEqual({ day: dateDay("2027-02-21"), streak: 2 });
  });

  it("across DST changes (New York: a 23-hour and a 25-hour day)", async () => {
    const { token } = await makePlayer();
    // 23:30 EST Sat 13 Mar 2027, 23:30 EDT Sun 14 Mar (clocks went forward that night), 00:30 EDT Mon 15 Mar.
    expect((await solveAt("2027-03-14T04:30:00Z", "America/New_York", token)).streak).toBe(1);
    expect(await solveAt("2027-03-15T03:30:00Z", "America/New_York", token)).toEqual({ day: dateDay("2027-03-14"), streak: 2 });
    expect(await solveAt("2027-03-15T04:30:00Z", "America/New_York", token)).toEqual({ day: dateDay("2027-03-15"), streak: 3 });
    // Fall back (Sun 7 Nov 2027): 00:30 EDT Sat 6 Nov, then 23:30 EST Sun 7 Nov, 25 h of local day later.
    const { token: t2 } = await makePlayer();
    expect((await solveAt("2027-11-06T04:30:00Z", "America/New_York", t2)).streak).toBe(1);
    expect(await solveAt("2027-11-08T04:30:00Z", "America/New_York", t2)).toEqual({ day: dateDay("2027-11-07"), streak: 2 });
  });

  it("a skipped local day or a failed Daily breaks it; the shown streak is 0 once a day is missed", async () => {
    const { token } = await makePlayer();
    await solveAt("2027-04-01T12:00:00Z", "Europe/London", token);
    expect((await solveAt("2027-04-02T12:00:00Z", "Europe/London", token)).streak).toBe(2);
    // The 3rd is skipped: on the 4th the streak shows 0 before playing, and restarts at 1.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-04-04T08:00:00Z"));
    expect((await call(players, "/api/me", { token, zone: "Europe/London" })).body.streak).toBe(0);
    vi.useRealTimers();
    expect((await solveAt("2027-04-04T12:00:00Z", "Europe/London", token)).streak).toBe(1);
    await failAt("2027-04-05T12:00:00Z", "Europe/London", token);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-04-05T13:00:00Z"));
    expect((await call(players, "/api/me", { token, zone: "Europe/London" })).body.streak).toBe(0);
    vi.useRealTimers();
    expect((await solveAt("2027-04-06T12:00:00Z", "Europe/London", token)).streak).toBe(1);
  });

  it("a player flying west (Tokyo, then Honolulu) doesn't lose or double count a date", async () => {
    const { token } = await makePlayer();
    expect(await solveAt("2027-05-10T01:00:00Z", "Asia/Tokyo", token)).toEqual({ day: dateDay("2027-05-10"), streak: 1 });
    // Honolulu is still on the 9th: an earlier date, played as today, leaves the streak as it is.
    const back = await solveAt("2027-05-10T05:00:00Z", "Pacific/Honolulu", token);
    expect(back).toEqual({ day: dateDay("2027-05-09"), streak: 1 });
    expect(await solveAt("2027-05-11T12:00:00Z", "Pacific/Honolulu", token)).toEqual({ day: dateDay("2027-05-11"), streak: 2 });
  });
});

describe("streaks on boards use each player's own date", () => {
  it("friends, profiles and the global streak board: alive or lapsed by the player's zone, not the viewer's", async () => {
    // 2027-08-10 12:00 UTC: 02:00 on the 11th in Kiritimati (UTC+14), 00:00 on the 10th in Etc/GMT+12.
    const now = Date.parse("2027-08-10T12:00:00Z");
    const viewer = (await makePlayer("Viewer")).player;
    const ahead = (await makePlayer("Ahead")).player;
    const behind = (await makePlayer("Behind")).player;
    const solved9th = (await dailyItem(dateDay("2027-08-09"))).id;
    for (const [p, zone] of [[ahead, "Pacific/Kiritimati"], [behind, "Etc/GMT+12"]] as const) {
      await db.prepare("UPDATE players SET time_zone = ?, cur_streak = 30, best_streak = 30, last_solved_puzzle_id = ? WHERE id = ?").bind(zone, solved9th, p.id).run();
      await addFriend(db, viewer, p.friend_code);
    }
    // Both solved the 9th: lapsed for Ahead (their yesterday is the 10th), alive for Behind (it's their 10th).
    const rows = await friendsBoard(db, viewer, solved9th, now);
    expect(Object.fromEntries(rows.map((r) => [r.name, r.streak]))).toMatchObject({ Ahead: 0, Behind: 30 });
    expect((await publicProfile(db, ahead.friend_code, now))!.streak).toBe(0);
    expect((await publicProfile(db, behind.friend_code, now))!.streak).toBe(30);
    forgetBoards();
    const names = (await globalBoard(db, dateDay("2027-08-09"), solved9th, null, now)).streaks.map((r) => r.name);
    expect(names).toContain("Behind");
    expect(names).not.toContain("Ahead");
  });
});

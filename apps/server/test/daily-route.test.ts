import { CONFIG, dayDate, fromB64url, ownerTag, signProgress, wordTokens } from "@initle/core";
import { env } from "cloudflare:workers";
import { describe, expect, it, onTestFinished } from "vitest";
import { daily } from "../src/daily/routes";
import { dailyPuzzle } from "../src/daily/schedule";
import { dailyStatsQuery, getDailyStats, toDailyStats } from "../src/daily/stats";
import { today } from "../src/platform/time-zones";
import { TOKEN_HEADER } from "../src/players/player";
import { players } from "../src/players/routes";
import { countingDb, dailyItem, db, forgetCaches, makePlayer, putResult } from "./helpers";

const SECRET = "test-progress-secret";
const testEnv = { ...env, PROGRESS_SECRET: SECRET } as Env;
const day = today();
const { item } = await dailyPuzzle(db, dayDate(day));
const firstWord = wordTokens(item.text)[0]!.index;

/** Call the Daily routes; resolves once the request's background work (stats, analytics) is done too. */
async function call(path: string, init: { body?: unknown; token?: string } = {}) {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.token) headers[TOKEN_HEADER] = init.token;
  const res = await daily.request(path, init.body ? { method: "POST", headers, body: JSON.stringify(init.body) } : { headers }, testEnv, ctx);
  await Promise.allSettled(pending);
  return { status: res.status, text: await res.clone().text(), body: (await res.json()) as Record<string, any> };
}
const guess = (body: Record<string, unknown>, token?: string) => call("/api/daily/guess", { body: { day, ...body }, token });

/** The JSON a signed progress token carries (readable by the page; the MAC is what can't be forged). */
const tokenBody = (t: string) => JSON.parse(new TextDecoder().decode(fromB64url(t.split(".")[0]!))) as { p: string };

describe("Daily progress tokens (#94)", () => {
  it("name an account by an opaque tag of its account id, never its friend code", async () => {
    const ada = await makePlayer();
    const { body } = await guess({ guess: "qqq zzz", made: 0 }, ada.token);
    const { p } = tokenBody(body.progress);
    expect(p).toBe(`daily:${day}:${await ownerTag(SECRET, ada.player.account_id)}`);
    expect(p).not.toContain(ada.player.friend_code);
    expect(p).not.toContain(ada.player.account_id);
    expect(await ownerTag(SECRET, (await makePlayer()).player.account_id)).not.toBe(p.split(":")[2]);
  });
});

const pastItem = (await dailyPuzzle(db, dayDate(day - 1))).item;
const olderItem = (await dailyPuzzle(db, dayDate(day - 2))).item;

describe("Daily archive day (a page left open past midnight)", () => {
  const archiveGuess = async (past: number, puzzle: string, token?: string) => {
    const word = wordTokens((past === day - 1 ? pastItem : olderItem).text)[0]!.index;
    const progress = await signProgress(SECRET, puzzle, { stage: 1, locked: [word] });
    const res = (await call("/api/daily/guess", { body: { day: past, guess: "qqq zzz", progress }, token })).body;
    return { res, word };
  };

  it("carries on from an unnamed token, the requester's own named token, or a guest's with no account", async () => {
    const { player, token } = await makePlayer();
    const past = day - 1;
    const mine = `daily:${past}:${await ownerTag(SECRET, player.account_id)}`;
    for (const [puzzle, t] of [[`daily:${past}`, token], [mine, token], [`daily:${past}:guest`, undefined]] as const) {
      const { res, word } = await archiveGuess(past, puzzle, t);
      expect(res).toMatchObject({ stage: 2, locked: [word] });
    }
  });

  it("restarts from another player's named token", async () => {
    const { token } = await makePlayer();
    const other = await makePlayer();
    const theirs = `daily:${day - 1}:${await ownerTag(SECRET, other.player.account_id)}`;
    expect((await archiveGuess(day - 1, theirs, token)).res).toMatchObject({ stage: 1, locked: [] });
    expect((await archiveGuess(day - 1, theirs)).res).toMatchObject({ stage: 1, locked: [] });
    expect((await archiveGuess(day - 1, `daily:${day - 1}:${other.player.friend_code}`, token)).res).toMatchObject({ stage: 1, locked: [] });
  });

  it("restarts from a token named by the player's own friend code (the format before #94)", async () => {
    const { player, token } = await makePlayer();
    expect((await archiveGuess(day - 1, `daily:${day - 1}:${player.friend_code}`, token)).res).toMatchObject({ stage: 1, locked: [] });
  });
});

describe("GET /api/daily", () => {
  it("never shows the answer, or the clue before it's earned, for a game in progress", async () => {
    const { token } = await makePlayer();
    for (let stage = 0; stage < CONFIG.STAGES; stage++) {
      const { text, body } = await call("/api/daily", { token });
      expect(text).not.toContain(item.text);
      expect(body.answer).toBeUndefined();
      if (stage === 0) expect(body.game).toBeNull();
      else {
        expect(body.game).toMatchObject({ done: false, stage });
        expect(body.game.answer).toBeUndefined();
        expect(body.game.hint).toBe(stage >= 2 ? item.hint : null);
      }
      if (stage < 2) expect(text).not.toContain(JSON.stringify(item.hint));
      await guess({ guess: `qqq zzz ${stage}`, made: stage }, token);
    }
    // Finished: now the answer.
    expect((await call("/api/daily", { token })).body.game).toMatchObject({ done: true, answer: item.text });
  });

  it("shows a guest (no token) the puzzle only", async () => {
    const { text, body } = await call("/api/daily");
    expect(body.game).toBeUndefined();
    expect(text).not.toContain(item.text);
    expect(text).not.toContain(JSON.stringify(item.hint));
  });
});

describe("About this (#92)", () => {
  const about = "A blurb only for after the game";
  const setAbout = async (value: string | null) => {
    await db.prepare("UPDATE puzzles SET about = ? WHERE id = ?").bind(value, item.id).run();
    forgetCaches();
  };
  /** Today's Daily played to the end with wrong guesses, by an account and by a guest; every reply before the end. */
  async function playOut() {
    const { token } = await makePlayer();
    const before: string[] = [(await call("/api/daily", { token })).text, (await call("/api/daily")).text];
    let account: Record<string, any> = {};
    let guest: Record<string, any> = {};
    for (let i = 0; i < CONFIG.STAGES; i++) {
      account = (await guess({ guess: `qqq zzz ${i}`, made: i }, token)).body;
      guest = (await guess({ guess: `qqq zzz ${i}`, progress: guest.progress })).body;
      if (!account.done) before.push(JSON.stringify(account), JSON.stringify(guest), (await call("/api/daily", { token })).text);
    }
    return { before: before.join("\n"), account, guest, reopened: (await call("/api/daily", { token })).body.game };
  }

  it("is sent only once the game is done, for an account and a guest", async () => {
    await setAbout(about);
    onTestFinished(() => setAbout(null));
    const { before, account, guest, reopened } = await playOut();
    expect(before).not.toContain("blurb");
    expect(before).not.toMatch(/"about"/);
    for (const done of [account, guest, reopened]) expect(done).toMatchObject({ done: true, answer: item.text, about });
  });

  it("is left out when the puzzle has none", async () => {
    const { account, guest, reopened } = await playOut();
    for (const done of [account, guest, reopened]) {
      expect(done.done).toBe(true);
      expect("about" in done).toBe(false);
    }
  });
});

/** The day's stats straight from D1 (getDailyStats keeps a copy for 60 s). */
const freshStats = async (d = day) => toDailyStats((await dailyStatsQuery(db, (await dailyItem(d), dayDate(d))).all<{ solved: number; guesses: number; n: number }>()).results);

describe("Daily stats", () => {
  it("count an account's game, not a play sent without a token", async () => {
    const before = await freshStats();
    let res = (await guess({ guess: "qqq zzz" })).body;
    let last: unknown;
    while (!res.done) res = (await guess({ guess: "qqq zzz", progress: (last = res.progress) })).body;
    expect(res).toMatchObject({ done: true, solved: false, answer: item.text });
    // Replaying the last token finishes again: still nothing counted.
    expect((await guess({ guess: "qqq zzz", progress: last })).body.done).toBe(true);
    expect(await freshStats()).toEqual(before);

    const { token } = await makePlayer();
    let fin: Record<string, any> = {};
    for (let made = 0; made < CONFIG.STAGES; made++) fin = (await guess({ guess: "qqq zzz", made }, token)).body;
    expect((await freshStats()).failed).toBe(before.failed + 1);
    // The finishing guess shows the stats with this game in them, as the counter did.
    expect(fin.stats).toEqual(await freshStats());
  });

  it("are counted from the day's finished games as the old counter did: solved after n guesses in s<n-1>, unsolved in failed", async () => {
    const d = 900;
    for (const [guesses, solved] of [[1, true], [2, true], [2, true], [5, true], [5, false], [3, false]] as const) await putResult((await makePlayer()).player.id, d, { guesses, solved });
    await putResult((await makePlayer()).player.id, d, { guesses: 2, solved: false, done: false }); // still playing
    await putResult((await makePlayer("hid", { hidden: true })).player.id, d, { guesses: 4, solved: true }); // hidden players count too
    expect(await freshStats(d)).toEqual({ s0: 1, s1: 2, s2: 0, s3: 1, s4: 1, failed: 2 });
    expect(await getDailyStats(db, (await dailyItem(d), dayDate(d)))).toEqual(await freshStats(d));
  });
});

describe("D1 trips (#93)", () => {
  async function counted(app: { request: typeof daily.request }, path: string, init: { body?: unknown; token?: string }) {
    // The Daily of the day is cached per isolate (daily/schedule.ts): warm, as on all but an isolate's first request.
    await dailyPuzzle(db, dayDate(day));
    const { db: cdb, trips } = countingDb(db);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (init.token) headers[TOKEN_HEADER] = init.token;
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
    const res = await app.request(path, init.body ? { method: "POST", headers, body: JSON.stringify(init.body) } : { headers }, { ...testEnv, DB: cdb }, ctx);
    return { trips: trips.n, body: (await res.json()) as Record<string, any> };
  }

  it("a guess takes 2: player and today's game in one, then the save (with the stats when it finishes)", async () => {
    const { token } = await makePlayer();
    // A token's first request in this isolate: the rate limit looks the player up (and caches its account), then
    // the game is read on its own: 3. From then on, 2.
    const first = await counted(daily, "/api/daily/guess", { body: { day, guess: "qqq zzz", made: 0 }, token });
    expect(first).toMatchObject({ trips: 3, body: { counted: true, stage: 1 } });
    const second = await counted(daily, "/api/daily/guess", { body: { day, guess: "qqq zzz", made: 1 }, token });
    expect(second).toMatchObject({ trips: 2, body: { counted: true, stage: 2 } });
    const win = await counted(daily, "/api/daily/guess", { body: { day, guess: item.text, made: 2 }, token });
    expect(win).toMatchObject({ trips: 2, body: { done: true, solved: true, counted: true } });
    expect(win.body.stats).toEqual(await freshStats());
  });

  it("opening today's Daily takes 1", async () => {
    const { token } = await makePlayer();
    await guess({ guess: "qqq zzz", made: 0 }, token);
    expect(await counted(daily, "/api/daily", { token })).toMatchObject({ trips: 1, body: { game: { stage: 1, done: false } } });
  });

  it("the leaderboard takes 2 (player, my rank) while the boards are cached", async () => {
    const { token } = await makePlayer();
    await guess({ guess: item.text, made: 0 }, token);
    await counted(daily, `/api/leaderboard?day=${day}`, { token }); // fills the boards
    const board = await counted(daily, `/api/leaderboard?day=${day}`, { token });
    expect(board).toMatchObject({ trips: 2, body: { me: { today: { solved: true, guesses: 1 } } } });
  });
});


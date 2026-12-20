import { CONFIG, dayDate, signProgress, wordTokens } from "@initle/core";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { dailyPuzzle } from "../src/content";
import { readGame } from "../src/daily";
import { dailyStatsQuery, getDailyStats, toDailyStats } from "../src/db";
import { today } from "../src/http";
import { daily } from "../src/routes/daily";
import { social } from "../src/routes/social";
import { TOKEN_HEADER } from "../src/social";
import { count, countingDb, db, makePlayer, putResult } from "./helpers";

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

/** A game in progress from before #50 kept the words found: its row has a guess count, `locked` NULL. */
const legacyRow = (playerId: string, guesses: number) =>
  db.prepare("INSERT INTO daily_results (player_id, day, guesses, solved, done, started_at) VALUES (?, ?, ?, 0, 0, 1000)").bind(playerId, day, guesses).run();

describe("Daily deploy-day recovery (locked NULL)", () => {
  it("carries over the words found from the page's unnamed token at the same guess", async () => {
    const { player, token } = await makePlayer();
    await legacyRow(player.id, 1);
    const progress = await signProgress(SECRET, `daily:${day}`, { stage: 1, locked: [firstWord] });
    const { body } = await guess({ guess: "qqq zzz", progress }, token);
    expect(body).toMatchObject({ counted: true, stage: 2, done: false });
    expect(body.locked).toEqual([firstWord]);
    expect(await readGame(db, player.id, day)).toMatchObject({ guesses: 2, locked: [firstWord], legacy: false });
  });

  it("ignores a token for another stage, another account or a guest", async () => {
    const other = await makePlayer();
    const tokens = [
      await signProgress(SECRET, `daily:${day}`, { stage: 2, locked: [firstWord] }),
      await signProgress(SECRET, `daily:${day}:${other.player.id}`, { stage: 1, locked: [firstWord] }),
      await signProgress(SECRET, `daily:${day}:guest`, { stage: 1, locked: [firstWord] }),
    ];
    for (const progress of tokens) {
      const { player, token } = await makePlayer();
      await legacyRow(player.id, 1);
      const { body } = await guess({ guess: "qqq zzz", progress }, token);
      expect(body).toMatchObject({ counted: true, stage: 2, locked: [] });
    }
  });

  it("answers a game finished before the server kept guesses as finished, with no guess list, and counts nothing again", async () => {
    // Finished on #50's deploy day: `locked` and `attempts` NULL. The page then keeps the guesses this device saved.
    const { player, token } = await makePlayer();
    await db
      .prepare("INSERT INTO daily_results (player_id, day, guesses, solved, done, started_at, finished_at) VALUES (?, ?, 2, 1, 1, 1000, 5000)")
      .bind(player.id, day)
      .run();
    const { body } = await call(`/api/daily?day=${day}`, { token });
    expect(body.game).toMatchObject({ done: true, solved: true, stage: 1, locked: [], attempts: [], answer: item.text });
    const again = await guess({ guess: item.text }, token);
    expect(again.body).toMatchObject({ counted: false, done: true, solved: true, attempts: [] });
    expect(await readGame(db, player.id, day)).toMatchObject({ guesses: 2, done: true, solved: true, legacy: true });
  });

  it("an account's own tokens are named for it, so another account can't take them", async () => {
    const ada = await makePlayer();
    const { body } = await guess({ guess: item.text.split(/\s+/)[0]! }, ada.token);
    const eve = await makePlayer();
    await legacyRow(eve.player.id, 1);
    expect((await guess({ guess: "qqq zzz", progress: body.progress }, eve.token)).body.locked).toEqual([]);
  });
});

const pastItem = (await dailyPuzzle(db, dayDate(day - 1))).item;

describe("Daily archive day (a page left open past midnight)", () => {
  const past = day - 1;
  const pastWord = wordTokens(pastItem.text)[0]!.index;
  const archiveGuess = async (puzzle: string, token?: string) => {
    const progress = await signProgress(SECRET, puzzle, { stage: 1, locked: [pastWord] });
    return (await call("/api/daily/guess", { body: { day: past, guess: "qqq zzz", progress }, token })).body;
  };

  it("carries on from an unnamed token, the requester's own named token, or a guest's with no account", async () => {
    const { player, token } = await makePlayer();
    for (const res of [await archiveGuess(`daily:${past}`, token), await archiveGuess(`daily:${past}:${player.id}`, token), await archiveGuess(`daily:${past}:guest`)])
      expect(res).toMatchObject({ stage: 2, locked: [pastWord] });
  });

  it("restarts from another player's named token", async () => {
    const { token } = await makePlayer();
    const other = await makePlayer();
    expect(await archiveGuess(`daily:${past}:${other.player.id}`, token)).toMatchObject({ stage: 1, locked: [] });
    expect(await archiveGuess(`daily:${past}:${other.player.id}`)).toMatchObject({ stage: 1, locked: [] });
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

/** The day's stats straight from D1 (getDailyStats keeps a copy for 60 s). */
const freshStats = async (d = day) => toDailyStats((await dailyStatsQuery(db, d).all<{ solved: number; guesses: number; n: number }>()).results);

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
    expect(await getDailyStats(db, d)).toEqual(await freshStats(d));
  });

  it("are no longer written to daily_stats", async () => {
    const before = await count("daily_stats");
    const { token } = await makePlayer();
    await guess({ guess: item.text, made: 0 }, token);
    expect(await count("daily_stats")).toBe(before);
  });
});

describe("D1 trips (#93)", () => {
  async function counted(app: { request: typeof daily.request }, path: string, init: { body?: unknown; token?: string }) {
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
    await counted(social, `/api/leaderboard?day=${day}`, { token }); // fills the boards
    const board = await counted(social, `/api/leaderboard?day=${day}`, { token });
    expect(board).toMatchObject({ trips: 2, body: { me: { today: { solved: true, guesses: 1 } } } });
  });
});


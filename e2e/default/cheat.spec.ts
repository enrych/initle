// Daily and Solo progress can't be forged: the server only trusts the stage and found words it signed itself.
import { CONFIG } from "@initle/core";
import { apiClient, createPlayer, learnTodaysAnswer, okBody, WRONG_GUESS, type ApiClient } from "../support/api";
import { expect, test } from "../support/fixtures";

/** Every word index a forged request could claim as found. */
const ALL_WORDS = Array.from({ length: 40 }, (_, i) => i);
const LAST_STAGE = CONFIG.STAGES - 1;

type Tile = { mine?: boolean };
type Result = { stage: number; locked: number[]; board: Tile[]; progress: string; done: boolean; solved?: boolean; answer?: string } & Record<string, any>;

const base64url = (text: string) => Buffer.from(text).toString("base64url");
const hasFoundWords = (result: Result) => result.board.some((tile) => tile.mine);

/** A device playing today's Daily: every call fails the test unless it answers 2xx. */
function dailyPlayer(api: ApiClient, day: number) {
  return async (body: object): Promise<Result> => okBody(await api.post("/api/daily/guess", { day, ...body }), `Daily guess ${JSON.stringify(body)}`);
}

async function today(baseURL: string) {
  return okBody(await apiClient(baseURL).get("/api/daily"), "today's Daily").day as number;
}

/** What a request without valid progress must get: the stage-1 board of an honest first miss, nothing more. */
function expectFreshStart(result: Result, honest: Result) {
  expect(result).toMatchObject({ stage: 1, locked: [], hint: null });
  expect(result.answer).toBeFalsy();
  expect(hasFoundWords(result)).toBe(false);
  expect(result.board).toEqual(honest.board);
}

test("Daily: forged locked/stage, tampered or made-up tokens and another puzzle's token are a fresh start", async ({ baseURL }) => {
  const day = await today(baseURL!);
  const guess = dailyPlayer(apiClient(baseURL!), day);
  const honest = await guess({ guess: WRONG_GUESS });
  expect(honest).toMatchObject({ stage: 1, locked: [] });
  expect(honest.answer).toBeFalsy();
  expect(honest.progress).toEqual(expect.any(String));

  // What clients from before signed progress sent: locked/stage without a token.
  expectFreshStart(await guess({ guess: WRONG_GUESS, locked: ALL_WORDS, stage: 3 }), honest);

  const [, mac] = honest.progress.split(".");
  const rewritten = `${base64url(JSON.stringify({ v: 1, p: `daily:${day}`, s: 3, l: ALL_WORDS }))}.${mac}`;
  for (const progress of [rewritten, `${base64url("{}")}.${base64url("x".repeat(32))}`, "garbage"]) {
    expectFreshStart(await guess({ guess: WRONG_GUESS, progress }), honest);
  }

  const solo = apiClient(baseURL!);
  const { id } = okBody(await solo.post("/api/solo/next", { packs: ["idioms"] }), "solo next");
  const soloMiss = okBody(await solo.post("/api/solo/guess", { id, guess: WRONG_GUESS }), "solo miss");
  expectFreshStart(await guess({ guess: WRONG_GUESS, progress: soloMiss.progress }), honest);
});

test("Daily: failing it honestly reaches the last stage and shows the answer", async ({ baseURL }) => {
  const guess = dailyPlayer(apiClient(baseURL!), await today(baseURL!));
  let result = await guess({ guess: WRONG_GUESS });
  while (!result.done) result = await guess({ guess: `${WRONG_GUESS} ${result.stage}`, progress: result.progress });
  expect(result).toMatchObject({ solved: false, stage: LAST_STAGE, answer: expect.any(String) });
});

test("Daily: a signed-in player's found words carry over, and replaying an old token rewinds nothing", async ({ baseURL }) => {
  const { day, answer } = await learnTodaysAnswer(baseURL!);
  const ada = await createPlayer(baseURL!, "Ada");
  const guess = dailyPlayer(ada.api, day);
  const first = await guess({ guess: answer.split(/\s+/)[0] });
  expect(first).toMatchObject({ stage: 1, done: false, newlyLocked: expect.any(Number) });
  expect(first.newlyLocked).toBeGreaterThan(0);

  const second = await guess({ guess: WRONG_GUESS, progress: first.progress });
  expect(second.stage).toBe(2);
  expect(second.locked).toEqual(expect.arrayContaining(first.locked));
  expect(hasFoundWords(second)).toBe(true);

  // With an account the server keeps today's game.
  const replay = await guess({ guess: WRONG_GUESS, progress: first.progress });
  expect(replay).toMatchObject({ stage: 3, done: false, counted: true });
  expect(replay.locked).toEqual(expect.arrayContaining(second.locked));

  const solved = await guess({ guess: answer, progress: replay.progress });
  expect(solved).toMatchObject({ done: true, solved: true, stage: 3, answer });
});

test("Daily: a signed-in cheater gets only the words they found and ranks below an honest solver", async ({ baseURL }) => {
  const { day, answer } = await learnTodaysAnswer(baseURL!);
  const firstWord = answer.split(/\s+/)[0];
  const ada = await createPlayer(baseURL!, "Ada");
  const honest = dailyPlayer(ada.api, day);
  const adaFirst = await honest({ guess: firstWord });
  await honest({ guess: WRONG_GUESS, progress: adaFirst.progress });
  const adaReplay = await honest({ guess: WRONG_GUESS, progress: adaFirst.progress });
  await honest({ guess: answer, progress: adaReplay.progress });

  const eve = await createPlayer(baseURL!, "Eve");
  const cheat = dailyPlayer(eve.api, day);
  for (let i = 0; i < CONFIG.STAGES; i++) {
    // "Every other word found" plus the first word would be solved on the first guess, if the server trusted it.
    const result = await cheat({ guess: firstWord, locked: ALL_WORDS.filter((x) => !adaFirst.locked.includes(x)), stage: 3 });
    expect(result.solved).toBe(false);
    expect(!!result.answer).toBe(i === LAST_STAGE);
    expect(result.stage).toBe(Math.min(i + 1, LAST_STAGE));
    expect(adaFirst.locked).toEqual(expect.arrayContaining(result.locked));
  }

  const board = async (player: typeof ada) => okBody(await player.api.get(`/api/leaderboard?day=${day}`), "leaderboard").me;
  const adaEntry = await board(ada);
  const eveEntry = await board(eve);
  expect(adaEntry.today).toMatchObject({ solved: true, guesses: 4 });
  expect(eveEntry.today).toMatchObject({ solved: false, guesses: CONFIG.STAGES });
  expect(adaEntry.rank).toBeLessThan(eveEntry.rank);

  // Replaying after finishing changes nothing. Other tests play today's Daily at the same time, so global ranks can
  // move: compare Ada's own result, and her place relative to Eve.
  await honest({ guess: answer, progress: adaFirst.progress });
  const adaAfter = await board(ada);
  expect(adaAfter.today).toEqual(adaEntry.today);
  expect(adaAfter.rank).toBeLessThan((await board(eve)).rank);
});

test("Daily: a double tap counts once, for the guess and for the finish", async ({ baseURL }) => {
  const { day, answer } = await learnTodaysAnswer(baseURL!);
  const tap = await createPlayer(baseURL!, "Tap");
  const guess = dailyPlayer(tap.api, day);
  const opened = async () => okBody(await tap.api.get("/api/daily"), "open the Daily").game;

  const miss = await guess({ guess: WRONG_GUESS, made: 0 });
  expect(miss).toMatchObject({ counted: true, stage: 1 });
  expect(miss.attempts).toHaveLength(1);
  // Opening it mid-game shows the game, but no answer, and no clue before stage 2.
  const midGame = await opened();
  expect(midGame).toMatchObject({ done: false, stage: 1, hint: null });
  expect(midGame).not.toHaveProperty("answer");
  expect(hasFoundWords(midGame)).toBe(false);
  expect(midGame.attempts).toHaveLength(1);

  const missAgain = await guess({ guess: WRONG_GUESS, made: 0 });
  expect(missAgain).toMatchObject({ counted: false, stage: 1 });
  expect(missAgain.attempts).toHaveLength(1);

  const taps = await Promise.all([0, 1, 2].map(() => guess({ guess: answer, made: 1 })));
  for (const result of taps) expect(result).toMatchObject({ done: true, solved: true, stage: 1 });
  expect(taps.filter((result) => result.counted)).toHaveLength(1);

  // A guess after finishing, even without `made`, shows the finished game.
  expect(await guess({ guess: WRONG_GUESS })).toMatchObject({ done: true, solved: true, stage: 1, answer, counted: false });
  expect(okBody(await tap.api.get(`/api/leaderboard?day=${day}`), "leaderboard").me.today).toMatchObject({ guesses: 2, solved: true });
  expect(okBody(await tap.api.get("/api/me"), "profile")).toMatchObject({ streak: 1, best: 1 });
  const finished = await opened();
  expect(finished).toMatchObject({ done: true, solved: true, answer, stats: expect.anything() });
  expect(finished.attempts).toHaveLength(2);
});

test("Daily: an archive day is practice, stateless on signed progress", async ({ baseURL }) => {
  const day = await today(baseURL!);
  expect(day, "TEST_NOW's Daily has an archive day before it").toBeGreaterThan(1);
  const tap = await createPlayer(baseURL!, "Tap");
  const old = okBody(await tap.api.post("/api/daily/guess", { day: day - 1, guess: WRONG_GUESS }), "archive guess");
  expect(old).toMatchObject({ stage: 1, progress: expect.any(String) });
  expect(old.counted).toBeUndefined();
  expect(okBody(await tap.api.get(`/api/daily?day=${day - 1}`), "open an archive day")).not.toHaveProperty("game");
});

test("Solo: forged progress shows nothing; honest play reveals to the end and keeps found words", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const post = async (path: string, body: object): Promise<Result> => okBody(await api.post(path, body), `${path} ${JSON.stringify(body)}`);
  const { id } = await post("/api/solo/next", { packs: ["idioms"] });
  const miss = await post("/api/solo/guess", { id, guess: WRONG_GUESS });

  const forged = await post("/api/solo/guess", { id, guess: WRONG_GUESS, locked: ALL_WORDS, stage: 3 });
  expect(forged).toMatchObject({ stage: 1, done: false });
  expect(forged.answer).toBeFalsy();
  expect(hasFoundWords(forged)).toBe(false);
  expect(forged.board).toEqual(miss.board);
  const forgedGiveUp = await post("/api/solo/giveup", { id, locked: ALL_WORDS });
  expect(hasFoundWords(forgedGiveUp)).toBe(false);
  expect(forgedGiveUp.answer).toBeTruthy();

  let revealed = miss;
  while (!revealed.done) revealed = await post("/api/solo/guess", { id, guess: "", reveal: true, progress: revealed.progress });
  expect(revealed).toMatchObject({ stage: LAST_STAGE, answer: expect.any(String) });
  expect(revealed.solved).toBeFalsy();

  const answer = revealed.answer!;
  const firstWord = await post("/api/solo/guess", { id, guess: answer.split(/\s+/)[0] });
  expect(firstWord.newlyLocked).toBeGreaterThan(0);
  expect(hasFoundWords(await post("/api/solo/giveup", { id, progress: firstWord.progress }))).toBe(true);
  expect(await post("/api/solo/guess", { id, guess: answer, progress: firstWord.progress })).toMatchObject({ done: true, solved: true, stage: 1 });
});

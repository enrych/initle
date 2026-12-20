// Daily/Solo progress can't be forged (#19): the server only trusts the stage and found words it signed itself.
import { assert, fetch, newToken, test } from "./fixtures";
import { randomBytes } from "node:crypto";

test("Daily and Solo progress can't be forged", async ({ baseURL }) => {
  const BASE = baseURL!;
  async function post(path: string, body: object, token?: string) {
    const res = await fetch(BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { "x-initle-token": token } : {}) },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    assert(res.ok, `${path} -> ${res.status} ${JSON.stringify(json)}`);
    return json;
  }
  const ALL = Array.from({ length: 40 }, (_, i) => i);
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const sameBoard = (a: any, b: any) => JSON.stringify(a.board) === JSON.stringify(b.board);
  const noneMine = (r: any) => r.board.every((t: any) => !t.mine);

  const { day, stages } = await (await fetch(`${BASE}/api/daily`)).json();
  const daily = (body: object, token?: string) => post("/api/daily/guess", { day, ...body }, token);

  // What an honest first miss gets: the stage-1 board, no hint, nothing found.
  const honest = await daily({ guess: "qqq zzz" });
  assert(honest.stage === 1 && honest.locked.length === 0 && !honest.answer && typeof honest.progress === "string", "honest first miss " + JSON.stringify(honest));

  // 1. Forged locked/stage without a token (what clients from before #19 send): treated as a fresh start.
  const forged = await daily({ guess: "qqq zzz", locked: ALL, stage: 3 });
  assert(forged.stage === 1 && forged.locked.length === 0 && forged.hint === null && !forged.answer, "forged locked/stage was honoured: " + JSON.stringify(forged));
  assert(noneMine(forged) && sameBoard(forged, honest), "forged request revealed more than stage 1");

  // 2. A tampered token (payload rewritten, signature kept) and a made-up one: ignored.
  const [, mac] = honest.progress.split(".");
  for (const progress of [`${b64(JSON.stringify({ v: 1, p: `daily:${day}`, s: 3, l: ALL }))}.${mac}`, `${b64("{}")}.${b64("x".repeat(32))}`, "garbage"]) {
    const r = await daily({ guess: "qqq zzz", progress });
    assert(r.stage === 1 && r.locked.length === 0 && r.hint === null && noneMine(r) && sameBoard(r, honest), "tampered token honoured: " + JSON.stringify(r));
  }

  // Learn the answer the honest way (fail it), following the signed tokens.
  let res = honest;
  while (!res.done) res = await daily({ guess: `qqq zzz ${res.stage}`, progress: res.progress });
  assert(!res.solved && res.answer && res.stage === stages - 1, "failing the daily " + JSON.stringify(res));
  const answer: string = res.answer;
  const firstWord = answer.split(/\s+/)[0];

  // 3. A token for another puzzle (a Solo one) doesn't carry over.
  const solo = await post("/api/solo/next", { packs: ["idioms"] });
  const soloMiss = await post("/api/solo/guess", { id: solo.id, guess: "qqq zzz" });
  const foreign = await daily({ guess: "qqq zzz", progress: soloMiss.progress });
  assert(foreign.stage === 1 && sameBoard(foreign, honest), "a Solo token moved to the Daily");

  // 4. Honest play by a signed-in player still works, and found words carry over through the token.
  const me = async (name: string) => {
    const token = newToken(18);
    await post("/api/me", { name, avatar: "🦊" }, token);
    return token;
  };
  const ada = await me(`Ada${randomBytes(2).toString("hex")}`);
  const g1 = await daily({ guess: firstWord }, ada);
  assert(g1.newlyLocked > 0 && g1.stage === 1 && !g1.done, "first word should lock: " + JSON.stringify(g1));
  const g2 = await daily({ guess: "qqq zzz", progress: g1.progress }, ada);
  assert(g2.stage === 2 && g1.locked.every((i: number) => g2.locked.includes(i)) && g2.board.some((t: any) => t.mine), "found words lost: " + JSON.stringify(g2));
  // With an account the server keeps today's game (#50): replaying an earlier token rewinds nothing.
  const replay = await daily({ guess: "qqq zzz", progress: g1.progress }, ada);
  assert(replay.stage === 3 && !replay.done && replay.counted && g2.locked.every((i: number) => replay.locked.includes(i)), "replayed token " + JSON.stringify(replay));
  const g3 = await daily({ guess: answer, progress: replay.progress }, ada);
  assert(g3.done && g3.solved && g3.stage === 3 && g3.answer === answer, "solving " + JSON.stringify(g3));

  // 5. A signed-in cheater gets nothing extra and the leaderboard counts every guess they made.
  const eve = await me(`Eve${randomBytes(2).toString("hex")}`);
  let e: any;
  for (let i = 0; i < stages; i++) {
    // Before #19: "every other word found" + the first word = solved on guess 1.
    e = await daily({ guess: firstWord, locked: ALL.filter((x) => !g1.locked.includes(x)), stage: 3 }, eve);
    const last = i === stages - 1;
    assert(!e.solved && !!e.answer === last && e.stage === Math.min(i + 1, stages - 1) && e.locked.every((x: number) => g1.locked.includes(x)), "cheater got more than the first word: " + JSON.stringify(e));
  }
  const board = async (token: string) => (await fetch(`${BASE}/api/leaderboard?day=${day}`, { headers: { "x-initle-token": token } })).json();
  const adaBoard = await board(ada);
  const eveBoard = await board(eve);
  assert(adaBoard.me?.today?.solved === true && adaBoard.me.today.guesses === 4, "Ada's leaderboard entry (replay must count) " + JSON.stringify(adaBoard.me));
  assert(eveBoard.me?.today?.solved === false && eveBoard.me.today.guesses === stages, "Eve's leaderboard entry " + JSON.stringify(eveBoard.me));
  assert(adaBoard.me.rank < eveBoard.me.rank, "the cheater ranks above an honest solver");
  // Replaying after finishing changes nothing on the leaderboard.
  await daily({ guess: answer, progress: g1.progress }, ada);
  // Other tests play today's Daily at the same time, so global ranks can move: compare Ada's own result, and her
  // place relative to Eve.
  const [adaAfter, eveAfter] = [await board(ada), await board(eve)];
  assert(JSON.stringify(adaAfter.me.today) === JSON.stringify(adaBoard.me.today) && adaAfter.me.rank < eveAfter.me.rank, "a replay after finishing changed the leaderboard " + JSON.stringify(adaAfter.me));

  // 5b. A double tap: the same guess sent twice at once counts once, and so does the finish (result, streak).
  const tap = await me(`Tap${randomBytes(2).toString("hex")}`);
  const miss = await daily({ guess: "qqq zzz", made: 0 }, tap);
  assert(miss.counted && miss.stage === 1 && miss.attempts.length === 1, "first miss " + JSON.stringify(miss));
  // Opening it mid-game shows the game, but no answer, and no clue before stage 2.
  const midGame = (await (await fetch(`${BASE}/api/daily`, { headers: { "x-initle-token": tap } })).json()).game;
  assert(midGame && !midGame.done && midGame.stage === 1 && !("answer" in midGame) && midGame.hint === null && noneMine(midGame) && midGame.attempts.length === 1, "opening mid-game " + JSON.stringify(midGame));
  const missAgain = await daily({ guess: "qqq zzz", made: 0 }, tap);
  assert(!missAgain.counted && missAgain.stage === 1 && missAgain.attempts.length === 1, "a re-sent miss counted " + JSON.stringify(missAgain));
  const taps = await Promise.all([0, 1, 2].map(() => daily({ guess: answer, made: 1 }, tap)));
  assert(taps.every((t) => t.done && t.solved && t.stage === 1) && taps.filter((t) => t.counted).length === 1, "double-tapped finish " + JSON.stringify(taps));
  // Guessing after finishing, even without `made`, shows the finished game.
  const after = await daily({ guess: "qqq zzz" }, tap);
  assert(after.done && after.solved && after.stage === 1 && after.answer === answer && !after.counted, "a guess after finishing " + JSON.stringify(after));
  const tapBoard = await board(tap);
  assert(tapBoard.me?.today?.guesses === 2 && tapBoard.me.today.solved, "double tap's result " + JSON.stringify(tapBoard.me));
  const tapMe = await (await fetch(`${BASE}/api/me`, { headers: { "x-initle-token": tap } })).json();
  assert(tapMe.streak === 1 && tapMe.best === 1, "double tap's streak " + JSON.stringify(tapMe));
  // Opening the Daily shows the finished game, attempts and all.
  const opened = await (await fetch(`${BASE}/api/daily`, { headers: { "x-initle-token": tap } })).json();
  assert(opened.game?.done && opened.game.solved && opened.game.answer === answer && opened.game.attempts.length === 2 && opened.game.stats, "opening a finished Daily " + JSON.stringify(opened.game));

  // 5c. Archive days are practice: stateless on signed progress, no effect on the account's game or streak.
  if (day > 1) {
    const old = await post("/api/daily/guess", { day: day - 1, guess: "qqq zzz" }, tap);
    assert(old.stage === 1 && typeof old.progress === "string" && old.counted === undefined, "archive guess " + JSON.stringify(old));
    const oldOpen = await (await fetch(`${BASE}/api/daily?day=${day - 1}`, { headers: { "x-initle-token": tap } })).json();
    assert(!("game" in oldOpen), "an archive day has server state");
  }

  // 6. Solo: forged progress on guess and give-up shows nothing; honest play reveals to the end.
  const sForged = await post("/api/solo/guess", { id: solo.id, guess: "qqq zzz", locked: ALL, stage: 3 });
  assert(sForged.stage === 1 && !sForged.done && !sForged.answer && noneMine(sForged) && sameBoard(sForged, soloMiss), "solo forged guess " + JSON.stringify(sForged));
  const sGive = await post("/api/solo/giveup", { id: solo.id, locked: ALL });
  assert(noneMine(sGive) && sGive.answer, "solo forged give-up marked words found");
  let s = soloMiss;
  while (!s.done) s = await post("/api/solo/guess", { id: solo.id, guess: "", reveal: true, progress: s.progress });
  assert(s.stage === stages - 1 && s.answer && !s.solved, "solo reveal to the end " + JSON.stringify(s));
  const s1 = await post("/api/solo/guess", { id: solo.id, guess: s.answer.split(/\s+/)[0] });
  assert(s1.newlyLocked > 0, "solo first word should lock");
  const sGive2 = await post("/api/solo/giveup", { id: solo.id, progress: s1.progress });
  assert(sGive2.board.some((t: any) => t.mine), "solo give-up lost the words found");
  const sSolve = await post("/api/solo/guess", { id: solo.id, guess: s.answer, progress: s1.progress });
  assert(sSolve.done && sSolve.solved && sSolve.stage === 1, "solo solve " + JSON.stringify(sSolve));
});

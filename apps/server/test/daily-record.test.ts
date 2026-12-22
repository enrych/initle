import { CONFIG, dayDate, TOKEN_HEADER } from "@initle/core";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { dailyPuzzle } from "../src/daily/schedule";
import { today } from "../src/platform/time-zones";
import { daily } from "../src/daily/routes";
import { players } from "../src/players/routes";
import { makePlayer, putResult, setStreak } from "./helpers";

// The streak and the Daily record belong to the account: the server is their only owner, and every device shows its copy.
const testEnv = { ...env, PROGRESS_SECRET: "test-progress-secret" } as Env;
const day = today();
const { item } = await dailyPuzzle(env.DB, dayDate(day));

async function call(app: { request: typeof players.request }, path: string, token: string, body?: unknown) {
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const headers = { "content-type": "application/json", [TOKEN_HEADER]: token };
  const res = await app.request(path, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers }, testEnv, ctx);
  return (await res.json()) as Record<string, any>;
}

describe("the account's Daily record", () => {
  it("comes with the player: played, wins, live streak, best, last day finished and solves by stage", async () => {
    const { player, token } = await makePlayer();
    await putResult(player.id, day - 3, { guesses: 2, solved: true });
    await putResult(player.id, day - 2, { guesses: 5, solved: false });
    await putResult(player.id, day - 1, { guesses: 1, solved: true });
    await setStreak(player.id, 1, 4, day - 1);
    const me = await call(players, "/api/me", token);
    expect(me.daily).toEqual({ played: 3, wins: 2, streak: 1, best: 4, lastDay: day - 1, dist: [1, 1, 0, 0, 0] });
  });

  it("is empty for a new player", async () => {
    const { token } = await makePlayer();
    expect((await call(players, "/api/me", token)).daily).toEqual({ played: 0, wins: 0, streak: 0, best: 0, lastDay: 0, dist: [0, 0, 0, 0, 0] });
  });

  it("comes back with the guess that finishes today's Daily, with the new streak", async () => {
    const { player, token } = await makePlayer();
    await putResult(player.id, day - 1, { guesses: 1, solved: true });
    await setStreak(player.id, 1, 1, day - 1);
    const res = await call(daily, "/api/daily/guess", token, { day, guess: item.text, made: 0 });
    expect(res).toMatchObject({ done: true, counted: true });
    expect(res.record).toEqual({ played: 2, wins: 2, streak: 2, best: 2, lastDay: day, dist: [2, 0, 0, 0, 0] });
  });

  it("a failed finish of today's Daily continues the streak and counts as played, not as a win", async () => {
    const { player, token } = await makePlayer();
    await putResult(player.id, day - 1, { guesses: 1, solved: true });
    await setStreak(player.id, 1, 1, day - 1);
    let res: Record<string, any> = {};
    for (let made = 0; made < CONFIG.STAGES; made++) res = await call(daily, "/api/daily/guess", token, { day, guess: "qqq zzz", made });
    expect(res).toMatchObject({ done: true, solved: false, counted: true });
    expect(res.record).toEqual({ played: 2, wins: 1, streak: 2, best: 2, lastDay: day, dist: [1, 0, 0, 0, 0] });
  });
});

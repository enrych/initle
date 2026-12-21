// The maintenance switch: a Worker with MAINTENANCE=writes answers writes with 503 "back in a minute", keeps reads and
// Solo working, serves existing players and makes no new ones. Its one player is made by global setup before it starts.
import { AVATAR, apiClient, newToken, okBody, WRONG_GUESS } from "../support/api";
import { expect, test } from "../support/fixtures";
import { MAINTENANCE_PLAYER_TOKEN } from "../support/workers";

const RETRY_AFTER_SECONDS = "60";

test("reads still work for an existing player", async ({ baseURL }) => {
  const known = apiClient(baseURL!, { token: MAINTENANCE_PLAYER_TOKEN });
  expect(okBody(await known.get("/api/daily"), "the Daily").day).toEqual(expect.any(Number));
  expect(okBody(await known.get("/api/me"), "the existing player").name).toBe("Known");
  expect((await known.get("/api/leaderboard")).status).toBe(200);
});

test("writes answer 503, back in a minute", async ({ baseURL }) => {
  const known = apiClient(baseURL!, { token: MAINTENANCE_PLAYER_TOKEN });
  const { day } = okBody(await known.get("/api/daily"), "the Daily");
  const writes: [string, object][] = [
    ["/api/daily/guess", { day, guess: WRONG_GUESS }],
    ["/api/me", { name: "Renamed", avatar: AVATAR }],
    ["/api/rooms", {}],
    ["/api/friends", { code: "ABCDEF" }],
  ];
  for (const [path, body] of writes) {
    const res = await known.post(path, body);
    expect(res.status, path).toBe(503);
    expect(res.headers.get("retry-after"), path).toBe(RETRY_AFTER_SECONDS);
    expect(res.body.error, path).toMatch(/Back in a minute/);
  }
});

test("Solo works, and a new visitor plays on as a guest without a player", async ({ baseURL }) => {
  const visitor = apiClient(baseURL!, { token: newToken() });
  const next = okBody(await visitor.post("/api/solo/next", { packs: ["idioms"], exclude: [] }), "solo next");
  okBody(await visitor.post("/api/solo/guess", { id: next.id, guess: WRONG_GUESS }), "solo guess");
  expect(okBody(await visitor.get("/api/daily"), "a new visitor's Daily")).not.toHaveProperty("game");
  const me = await visitor.get("/api/me");
  expect(me.status).toBe(200);
  expect(me.body).toBeNull();
});

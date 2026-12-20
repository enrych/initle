// The maintenance switch (#93): a Worker with MAINTENANCE=writes answers writes with 503 "back in a minute",
// keeps reads and Solo working, serves existing players and makes no new ones. Its one player (E2E_MAINT_TOKEN)
// is made by global setup before it starts.
import { assert, fetch, newToken, test } from "./fixtures";

test("MAINTENANCE=writes pauses writes, keeps reads and Solo", async ({ baseURL }) => {
  const KNOWN = process.env.E2E_MAINT_TOKEN!;
  const call = async (path: string, { method = "GET", token, body }: { method?: string; token?: string; body?: object } = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers["x-initle-token"] = token;
    const res = await fetch(baseURL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, retry: res.headers.get("retry-after"), body: await res.json() };
  };

  // Reads: the Daily, an existing player.
  const { day } = (await call("/api/daily", { token: KNOWN })).body;
  assert(day, "the Daily puzzle should still load");
  const me = await call("/api/me", { token: KNOWN });
  assert(me.status === 200 && me.body?.name === "Known", "existing player " + JSON.stringify(me));
  assert((await call("/api/leaderboard", { token: KNOWN })).status === 200, "leaderboard");

  // Writes: 503, back in a minute.
  for (const [method, path, body] of [
    ["POST", "/api/daily/guess", { day, guess: "qqq zzz" }],
    ["POST", "/api/me", { name: "Renamed", avatar: "🦊" }],
    ["POST", "/api/rooms", {}],
    ["POST", "/api/friends", { code: "ABCDEF" }],
  ] as const) {
    const r = await call(path, { method, token: KNOWN, body });
    assert(r.status === 503 && r.retry === "60" && /Back in a minute/.test(r.body.error), `${method} ${path} ${JSON.stringify(r)}`);
  }

  // Solo works, and a new visitor plays on as a guest: no player is made.
  const fresh = newToken();
  const next = await call("/api/solo/next", { method: "POST", token: fresh, body: { packs: ["idioms"], exclude: [] } });
  assert(next.status === 200, "solo next " + JSON.stringify(next));
  const solo = await call("/api/solo/guess", { method: "POST", token: fresh, body: { id: next.body.id, guess: "qqq zzz" } });
  assert(solo.status === 200, "solo guess " + JSON.stringify(solo));
  const daily = await call("/api/daily", { token: fresh });
  assert(daily.status === 200 && !("game" in daily.body), "a new visitor's Daily " + JSON.stringify(daily.body));
  const guest = await call("/api/me", { token: fresh });
  assert(guest.status === 200 && guest.body === null, "a new visitor got a player " + JSON.stringify(guest));
});

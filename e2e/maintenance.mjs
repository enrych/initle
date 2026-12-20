// The maintenance switch (#93): a Worker with MAINTENANCE=writes answers writes with 503 "back in a minute",
// keeps reads and Solo working, serves existing players and makes no new ones.
// Usage: MAINT_TOKEN=<token of a player made before it started> node e2e/maintenance.mjs http://localhost:8791
import { randomBytes } from "node:crypto";

const BASE = process.argv[2] ?? "http://localhost:8791";
const KNOWN = process.env.MAINT_TOKEN;
const fail = (msg) => {
  console.error(`MAINTENANCE E2E FAILED: ${msg}`);
  process.exit(1);
};
if (!KNOWN) fail("MAINT_TOKEN is not set (scripts/e2e.sh makes that player)");

async function call(path, { method = "GET", token, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers["x-initle-token"] = token;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, retry: res.headers.get("retry-after"), body: await res.json() };
}

// Reads: the Daily, an existing player.
const { day } = (await call("/api/daily", { token: KNOWN })).body;
if (!day) fail("the Daily puzzle should still load");
const me = await call("/api/me", { token: KNOWN });
if (me.status !== 200 || me.body?.name !== "Known") fail("existing player " + JSON.stringify(me));
if ((await call("/api/leaderboard", { token: KNOWN })).status !== 200) fail("leaderboard");

// Writes: 503, back in a minute.
for (const [method, path, body] of [
  ["POST", "/api/daily/guess", { day, guess: "qqq zzz" }],
  ["POST", "/api/me", { name: "Renamed", avatar: "🦊" }],
  ["POST", "/api/rooms", {}],
  ["POST", "/api/friends", { code: "ABCDEF" }],
]) {
  const r = await call(path, { method, token: KNOWN, body });
  if (r.status !== 503 || r.retry !== "60" || !/Back in a minute/.test(r.body.error)) fail(`${method} ${path} ${JSON.stringify(r)}`);
}

// Solo works, and a new visitor plays on as a guest: no player is made.
const fresh = randomBytes(16).toString("hex");
const next = await call("/api/solo/next", { method: "POST", token: fresh, body: { packs: ["idioms"], exclude: [] } });
if (next.status !== 200) fail("solo next " + JSON.stringify(next));
const solo = await call("/api/solo/guess", { method: "POST", token: fresh, body: { id: next.body.id, guess: "qqq zzz" } });
if (solo.status !== 200) fail("solo guess " + JSON.stringify(solo));
const daily = await call("/api/daily", { token: fresh });
if (daily.status !== 200 || "game" in daily.body) fail("a new visitor's Daily " + JSON.stringify(daily.body));
const guest = await call("/api/me", { token: fresh });
if (guest.status !== 200 || guest.body !== null) fail("a new visitor got a player " + JSON.stringify(guest));
console.log("MAINTENANCE OK");

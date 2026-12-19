// Analytics (#43): the Worker sends PostHog events server-side, keyed by the player's account id.
// Starts a stand-in for PostHog on port 8796; the Worker must run with
// POSTHOG_HOST=http://localhost:8796 and POSTHOG_KEY=test (see scripts/e2e.sh).
// Usage: node e2e/posthog.mjs [http://localhost:8787]
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

const BASE = process.argv[2] ?? "http://localhost:8787";
const fail = (msg) => {
  console.error(`POSTHOG E2E FAILED: ${msg}`);
  process.exit(1);
};
const assert = (cond, msg) => cond || fail(msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The stand-in: records every event it is sent.
const events = [];
const stub = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    try {
      const json = JSON.parse(body);
      if (req.url !== "/batch/" || req.method !== "POST" || json.api_key !== "test" || !Array.isArray(json.batch)) throw new Error(`bad capture ${req.method} ${req.url} ${body}`);
      events.push(...json.batch);
      res.writeHead(200, { "content-type": "application/json" }).end('{"status":"Ok"}');
    } catch (e) {
      console.error(String(e));
      events.push({ event: "BAD_REQUEST" });
      res.writeHead(400).end();
    }
  });
});
await new Promise((r) => stub.listen(8796, r));

const of = (id, name) => events.filter((e) => e.properties?.distinct_id === id && (!name || e.event === name));
/** Wait until `pred` holds (events arrive via waitUntil, after the response). */
async function until(pred, msg) {
  for (let i = 0; i < 60 && !pred(); i++) await sleep(50);
  assert(pred(), msg);
}
/** Give stray events time to arrive, then check none did. */
async function quiet(before, msg) {
  await sleep(800);
  assert(events.length === before, `${msg}: ${JSON.stringify(events.slice(before))}`);
}

function player(name) {
  const token = randomBytes(16).toString("hex");
  const call = async (path, body, withToken = true) => {
    const res = await fetch(BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(withToken ? { "x-initle-token": token } : {}) },
      body: JSON.stringify(body ?? {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) fail(`${name} ${path} -> ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  return { name, token, call, id: null };
}
async function register(p) {
  p.id = (await p.call("/api/me", { name: p.name, avatar: "🦊" })).id;
  assert(/^[A-Z0-9]{6}$/.test(p.id ?? ""), `${p.name} has no friend code`);
}

/** Opens a socket and joins `code`; resolves once seated. */
async function seat(p, code) {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${code}`);
  let seated = false;
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "view" && m.view.me) seated = true;
  });
  await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
  ws.send(JSON.stringify({ type: "join", token: p.token, name: p.name, avatar: "🦊" }));
  for (let i = 0; i < 100 && !seated; i++) await sleep(50);
  assert(seated, `${p.name} couldn't join ${code}`);
  return ws;
}

try {
  const { day, stages } = await (await fetch(`${BASE}/api/daily`)).json();

  // 1. No token, or a token with no player behind it: nothing is sent.
  const guest = player("Guest");
  let before = events.length;
  await guest.call("/api/daily/guess", { day, guess: "qqq zzz" }, false);
  const solo = await guest.call("/api/solo/next", { packs: ["idioms"], exclude: [] }, false);
  await guest.call("/api/solo/guess", { id: solo.id, guess: "qqq zzz" }, false);
  await guest.call("/api/daily/guess", { day, guess: "qqq zzz" });
  await guest.call("/api/solo/next", { packs: ["idioms"], exclude: [] });
  await quiet(before, "events sent without a player");

  // 2. A registered player: several Daily guesses and Solo plays make one player_active, and failing the Daily one daily_finished.
  const ada = player("Ada");
  await register(ada);
  let res = await ada.call("/api/daily/guess", { day, guess: "qqq zzz" });
  let last = null;
  while (!res.done) res = await ada.call("/api/daily/guess", { day, guess: `qqq zzz ${res.stage}`, progress: (last = res.progress) });
  await until(() => of(ada.id, "daily_finished").length === 1, "no daily_finished for Ada");
  // Replaying the last progress token finishes the Daily again, but daily_finished isn't sent twice.
  assert((await ada.call("/api/daily/guess", { day, guess: "qqq zzz again", progress: last })).done, "replayed final guess");
  const adaSolo = await ada.call("/api/solo/next", { packs: ["idioms"], exclude: [] });
  await ada.call("/api/solo/guess", { id: adaSolo.id, guess: "qqq zzz" });
  await sleep(800);
  assert(of(ada.id, "player_active").length === 1, `Ada's player_active count: ${of(ada.id, "player_active").length}`);
  assert(of(ada.id, "daily_finished").length === 1, `Ada's daily_finished count: ${of(ada.id, "daily_finished").length}`);
  const fin = of(ada.id, "daily_finished")[0].properties;
  assert(fin.solved === false && fin.stage === stages - 1 && fin.day === day, "daily_finished properties " + JSON.stringify(fin));

  // Every event: the account id, game, person profiles off, no IP or geo, no guest flag; never names or tokens.
  for (const e of of(ada.id)) {
    const p = e.properties;
    assert(p.game === "initle" && p.$process_person_profile === false && !("is_guest" in p), "event properties " + JSON.stringify(e));
    assert(p.$ip === null && p.$geoip_disable === true, "event keeps IP/geo " + JSON.stringify(e));
    assert(typeof e.timestamp === "string" && !JSON.stringify(e).includes(ada.token) && !JSON.stringify(e).includes("Ada"), "event leaks identity " + JSON.stringify(e));
  }

  // 3. Rooms: room_joined with the mode for each new seat (not a reconnect); seated guests send nothing.
  const [bo, cy] = [player("Bo"), player("Cy")];
  await register(bo);
  await register(cy);
  const { code } = await bo.call("/api/rooms", {}, false);
  const boWs = await seat(bo, code);
  await until(() => of(bo.id, "room_joined").length === 1 && of(bo.id, "player_active").length === 1, "no room_joined/player_active for Bo");
  assert(of(bo.id, "room_joined")[0].properties.mode === "party", "Bo's room_joined mode " + JSON.stringify(of(bo.id, "room_joined")));
  boWs.send(JSON.stringify({ type: "settings", mode: "race" }));
  await sleep(300);
  const cyWs = await seat(cy, code);
  await until(() => of(cy.id, "room_joined").length === 1, "no room_joined for Cy");
  assert(of(cy.id, "room_joined")[0].properties.mode === "race", "Cy's room_joined mode " + JSON.stringify(of(cy.id, "room_joined")));
  before = events.length;
  const roomGuest = player("Dee");
  const deeWs = await seat(roomGuest, code);
  cyWs.close();
  const cyAgain = await seat(cy, code);
  await quiet(before, "guest seat or reconnect sent events");
  for (const ws of [boWs, deeWs, cyAgain]) ws.close();

  assert(!events.some((e) => e.event === "BAD_REQUEST"), "the stand-in got a malformed capture");
  console.log(`POSTHOG E2E OK (${events.length} events)`);
} finally {
  stub.close();
}
process.exit(0);

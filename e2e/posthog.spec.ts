// Analytics (#43) and accounts (#44): every visitor gets a player with a private UUIDv7 account id on their first
// token-bearing request, and the Worker sends PostHog events server-side keyed by that account id. Runs on the
// analytics Worker (POSTHOG_HOST: the `posthog` stand-in), one test at a time, and reads that Worker's local D1
// (wrangler d1 execute) to check every player has an account id.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { WORKERS_DIR } from "../playwright.config";
import { assert, fetch, sleep, test, WebSocket } from "./fixtures";

const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Query the analytics Worker's local D1. */
function d1(sql: string): any[] {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", `../../${WORKERS_DIR}/analytics/state`, "--json", "--command", sql], {
    cwd: "apps/server",
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out)[0].results;
}

test("analytics: events keyed by a private account id, never leaked", async ({ baseURL, posthog }) => {
  const BASE = baseURL!;
  const { events } = posthog;
  /** Every response body and room message, to check no account id ever reaches a browser. */
  const seen: string[] = [];
  const of = (id: string, name?: string) => events.filter((e) => e.properties?.distinct_id === id && (!name || e.event === name));
  /** Wait until `pred` holds (events arrive via waitUntil, after the response). */
  async function until(pred: () => boolean, msg: string) {
    for (let i = 0; i < 60 && !pred(); i++) await sleep(50);
    assert(pred(), msg);
  }
  /** Give stray events time to arrive, then check none did. */
  async function quiet(before: number, msg: string) {
    await sleep(800);
    assert(events.length === before, `${msg}: ${JSON.stringify(events.slice(before))}`);
  }

  type P = { name: string; token: string; call: (path: string, body?: object, withToken?: boolean) => Promise<any>; get: (path: string) => Promise<any>; id: string | null; account: string | null };
  function player(name: string): P {
    const token = randomBytes(16).toString("hex");
    const call = async (path: string, body?: object, withToken = true) => {
      const res = await fetch(BASE + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...(withToken ? { "x-initle-token": token } : {}) },
        body: JSON.stringify(body ?? {}),
      });
      const text = await res.text();
      seen.push(text);
      const json = (() => {
        try {
          return JSON.parse(text);
        } catch {
          return {};
        }
      })();
      assert(res.ok, `${name} ${path} -> ${res.status} ${JSON.stringify(json)}`);
      return json;
    };
    const get = async (path: string) => {
      const res = await fetch(BASE + path, { headers: { "x-initle-token": token } });
      const text = await res.text();
      seen.push(text);
      assert(res.ok, `${name} GET ${path} -> ${res.status} ${text}`);
      return JSON.parse(text);
    };
    return { name, token, call, get, id: null, account: null };
  }

  /** Run `action` for `p` alone and learn p's account id from the events it sends (all with one distinct_id). */
  async function learnAccount(p: P, action: () => Promise<unknown>) {
    const before = events.length;
    await action();
    await until(() => events.length > before, `no events for ${p.name}`);
    await sleep(500);
    const ids = new Set(events.slice(before).map((e) => e.properties?.distinct_id));
    assert(ids.size === 1, `${p.name}'s events have ${ids.size} distinct ids: ${[...ids]}`);
    p.account = [...ids][0];
    assert(V7.test(p.account!), `${p.name}'s distinct_id isn't a UUIDv7: ${p.account}`);
    assert(p.account !== p.id, `${p.name}'s distinct_id is the friend code`);
  }
  async function register(p: P) {
    p.id = (await p.call("/api/me", { name: p.name, avatar: "🦊" })).id;
    assert(/^[A-Z0-9]{6}$/.test(p.id ?? ""), `${p.name} has no friend code`);
  }

  /** Opens a socket and joins `code`; resolves once seated. */
  async function seat(p: P, code: string) {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${code}`) as WebSocket & { seat?: any };
    let seated = false;
    ws.addEventListener("message", (e) => {
      seen.push(String(e.data));
      const m = JSON.parse(e.data);
      if (m.type === "view" && m.view.me) {
        seated = true;
        ws.seat = m.view.players.find((x: any) => x.id === m.view.me);
      }
    });
    await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
    ws.send(JSON.stringify({ type: "join", token: p.token, name: p.name, avatar: "🦊" }));
    for (let i = 0; i < 100 && !seated; i++) await sleep(50);
    assert(seated, `${p.name} couldn't join ${code}`);
    return ws;
  }

  const { day, stages } = await (await fetch(`${BASE}/api/daily`)).json();

  // 1. No token: nothing is sent and no player is made.
  const guest = player("Guest");
  let before = events.length;
  await guest.call("/api/daily/guess", { day, guess: "qqq zzz" }, false);
  const solo = await guest.call("/api/solo/next", { packs: ["idioms"], exclude: [] }, false);
  await guest.call("/api/solo/guess", { id: solo.id, guess: "qqq zzz" }, false);
  await quiet(before, "events sent without a token");

  // 2. A brand-new visitor: their first Daily guess (no /api/me first) makes their player and account.
  await learnAccount(guest, () => guest.call("/api/daily/guess", { day, guess: "qqq zzz" }));
  let res = await guest.call("/api/daily/guess", { day, guess: "qqq zzz 2" });
  while (!res.done) res = await guest.call("/api/daily/guess", { day, guess: `qqq zzz ${res.stage}`, progress: res.progress });
  const board = await guest.get(`/api/leaderboard?day=${day}`);
  assert(board.me?.today?.done === true, "the new visitor's Daily wasn't counted on their player " + JSON.stringify(board.me));
  await until(() => of(guest.account!, "daily_finished").length === 1, "no daily_finished for the new visitor");
  guest.id = (await guest.get("/api/me")).id;
  assert(/^[A-Z0-9]{6,7}$/.test(guest.id!), "new visitor has no friend code");
  // Solo also counts for a new visitor.
  const fresh = player("Fresh");
  await learnAccount(fresh, () => fresh.call("/api/solo/next", { packs: ["idioms"], exclude: [] }));

  // 3. A registered player: several Daily guesses and Solo plays make one player_active, and failing the Daily one daily_finished.
  const ada = player("Ada");
  await register(ada);
  await learnAccount(ada, async () => (res = await ada.call("/api/daily/guess", { day, guess: "qqq zzz" })));
  let last = null;
  while (!res.done) res = await ada.call("/api/daily/guess", { day, guess: `qqq zzz ${res.stage}`, progress: (last = res.progress) });
  await until(() => of(ada.account!, "daily_finished").length === 1, "no daily_finished for Ada");
  // Re-sending the final guess (with its progress token) shows the finished Daily, but counts nothing again:
  // no second daily_finished, no second entry in the day's stats (#50). This test runs alone, so the stats hold still.
  await sleep(500);
  const failed = () => d1(`SELECT COUNT(*) AS failed FROM daily_results r JOIN puzzles z ON z.id = r.puzzle_id WHERE z.daily_date = date('2026-11-01', '+${day - 1} days') AND r.failed_at IS NOT NULL`)[0]?.failed;
  const failedBefore = failed();
  const again = await Promise.all([0, 1].map(() => ada.call("/api/daily/guess", { day, guess: `qqq zzz ${stages - 1}`, progress: last })));
  assert(again.every((r) => r.done && !r.solved && r.counted === false), "re-sent final guess " + JSON.stringify(again));
  await sleep(500);
  assert(failed() === failedBefore, "a re-sent final guess counted in the day's stats again");
  const adaSolo = await ada.call("/api/solo/next", { packs: ["idioms"], exclude: [] });
  await ada.call("/api/solo/guess", { id: adaSolo.id, guess: "qqq zzz" });
  await sleep(800);
  assert(of(ada.account!, "player_active").length === 1, `Ada's player_active count: ${of(ada.account!, "player_active").length}`);
  assert(of(ada.account!, "daily_finished").length === 1, `Ada's daily_finished count: ${of(ada.account!, "daily_finished").length}`);
  const fin = of(ada.account!, "daily_finished")[0].properties;
  assert(fin.solved === false && fin.stage === stages - 1 && fin.day === day, "daily_finished properties " + JSON.stringify(fin));
  assert(of(ada.id!).length === 0, "events keyed by Ada's friend code");

  // Every event: the account id, game, person profiles off, no IP or geo, no guest flag; never names or tokens.
  for (const e of of(ada.account!)) {
    const p = e.properties;
    assert(p.game === "initle" && p.$process_person_profile === false && !("is_guest" in p), "event properties " + JSON.stringify(e));
    assert(p.$ip === null && p.$geoip_disable === true, "event keeps IP/geo " + JSON.stringify(e));
    assert(typeof e.timestamp === "string" && !JSON.stringify(e).includes(ada.token) && !JSON.stringify(e).includes("Ada"), "event leaks identity " + JSON.stringify(e));
  }

  // 4. Rooms: room_joined with the mode for each new seat (not a reconnect), new visitors included.
  const [bo, cy] = [player("Bo"), player("Cy")];
  await register(bo);
  await register(cy);
  const { code } = await bo.call("/api/rooms", {}, false);
  let boWs!: Awaited<ReturnType<typeof seat>>;
  await learnAccount(bo, async () => (boWs = await seat(bo, code)));
  await until(() => of(bo.account!, "room_joined").length === 1 && of(bo.account!, "player_active").length === 1, "no room_joined/player_active for Bo");
  assert(of(bo.account!, "room_joined")[0].properties.mode === "classic", "Bo's room_joined mode " + JSON.stringify(of(bo.account!, "room_joined")));
  boWs.send(JSON.stringify({ type: "settings", mode: "race" }));
  await sleep(300);
  let cyWs!: Awaited<ReturnType<typeof seat>>;
  await learnAccount(cy, async () => (cyWs = await seat(cy, code)));
  await until(() => of(cy.account!, "room_joined").length === 1, "no room_joined for Cy");
  assert(of(cy.account!, "room_joined")[0].properties.mode === "race", "Cy's room_joined mode " + JSON.stringify(of(cy.account!, "room_joined")));
  // Rooms never create players (#72): a token without one (its GET /api/me hasn't made it: over the new-player limit,
  // maintenance, or too slow) sits as a guest: no player row, no friend code, no events.
  const dee = player("Dee");
  const players = () => d1("SELECT COUNT(*) AS n FROM players")[0].n;
  const rowsBefore = players();
  before = events.length;
  let deeWs = await seat(dee, code);
  assert(deeWs.seat?.name === "Dee" && deeWs.seat.friendId === null, "Dee's guest seat " + JSON.stringify(deeWs.seat));
  await quiet(before, "a guest seat sent events");
  assert(players() === rowsBefore, "a room join made a player");
  deeWs.close();
  // The app's GET /api/me (always first) makes the player; the room finds it and the seat takes its account.
  dee.id = (await dee.get("/api/me")).id;
  assert(players() === rowsBefore + 1, "GET /api/me didn't make Dee's player");
  await learnAccount(dee, async () => (deeWs = await seat(dee, code)));
  assert(deeWs.seat?.friendId === dee.id, `Dee's seat after /api/me: ${JSON.stringify(deeWs.seat)} (expected ${dee.id})`);
  before = events.length;
  cyWs.close();
  const cyAgain = await seat(cy, code);
  await quiet(before, "a reconnect sent events");
  for (const ws of [boWs, deeWs, cyAgain]) ws.close();

  // 5. Account ids are private: never in an API response or a room view.
  for (const p of [guest, fresh, ada, bo, cy, dee]) {
    await p.get("/api/me");
    await p.get("/api/friends");
    await p.get("/api/account");
  }
  const accounts = [guest, fresh, ada, bo, cy, dee].map((p) => p.account!);
  assert(new Set(accounts).size === accounts.length, "two players share an account id");
  const leaked = accounts.filter((a) => seen.some((t) => t.includes(a)));
  assert(leaked.length === 0, `account ids in API responses or room messages: ${leaked}`);
  assert(!seen.some((t) => /"account_?id"/i.test(t)), "an account_id field reached the browser");

  // 6. In the database: every player has a unique UUIDv7 account id, and the events' ids are those players'.
  const rows = d1("SELECT friend_code AS id, account_id FROM players");
  assert(rows.length > 0 && rows.every((r) => V7.test(r.account_id ?? "")), "players without a valid account_id: " + JSON.stringify(rows.filter((r) => !V7.test(r.account_id ?? ""))));
  assert(new Set(rows.map((r) => r.account_id)).size === rows.length, "duplicate account_id in players");
  for (const p of [guest, ada, bo, cy, dee]) assert(rows.some((r) => r.id === p.id && r.account_id === p.account), `${p.name}'s events aren't keyed by their player's account_id`);

  assert(!events.some((e) => e.event === "BAD_REQUEST"), "the stand-in got a malformed capture");
  console.log(`${events.length} events`);
});

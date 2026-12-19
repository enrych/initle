// Analytics (#43, #44, #49): every visitor gets a player with a private UUIDv7 account id on their first
// token-bearing request, and the Worker sends PostHog events server-side keyed by that account id.
// #49: one event, game_opened, every time the app calls GET /api/me (once per open), with only the common properties
// and no de-duplication. Nothing else sends events: not the Daily, Solo, profile or room actions.
// Runs on the analytics Worker (POSTHOG_HOST: the `posthog` stand-in), one test at a time, and reads that Worker's
// local D1 (wrangler d1 execute) to check every player has an account id.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { WORKERS_DIR } from "../playwright.config";
import { assert, fetch, sleep, test, WebSocket } from "./fixtures";

/** Devices the test players use: a real User-Agent, and the $os/$browser/$device_type the server must read from it. */
const DEVICES = {
  iphoneSafari: {
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    want: { $os: "iOS", $browser: "Safari", $device_type: "Mobile" },
  },
  androidChrome: {
    ua: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    want: { $os: "Android", $browser: "Chrome", $device_type: "Mobile" },
  },
  macChrome: {
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    want: { $os: "macOS", $browser: "Chrome", $device_type: "Desktop" },
  },
  windowsEdge: {
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    want: { $os: "Windows", $browser: "Edge", $device_type: "Desktop" },
  },
} as const;
type DeviceName = keyof typeof DEVICES;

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

test("analytics: one game_opened per GET /api/me, keyed by a private account id, nothing else, never leaked", async ({ baseURL, posthog }) => {
  const BASE = baseURL!;
  const { events } = posthog;
  /** Every response body and room message, to check no account id ever reaches a browser. */
  const seen: string[] = [];
  const of = (id: string, name?: string) => events.filter((e) => e.properties?.distinct_id === id && (!name || e.event === name));
  type P = {
    name: string;
    token: string;
    app: boolean;
    device: DeviceName;
    call: (path: string, body?: object, withToken?: boolean) => Promise<any>;
    get: (path: string) => Promise<any>;
    id: string | null;
    account: string | null;
  };
  /** Wait until `pred` holds (events arrive via waitUntil, after the response). */
  async function until(pred: () => boolean, msg: string) {
    for (let i = 0; i < 100 && !pred(); i++) await sleep(50);
    assert(pred(), msg);
  }
  /** Wait until p has exactly `n` game_opened (and no more arrive). */
  async function expectOpened(p: P, n: number) {
    await until(() => of(p.account!, "game_opened").length >= n, `${p.name}: ${of(p.account!, "game_opened").length} of ${n} game_opened`);
    await sleep(300);
    assert(of(p.account!, "game_opened").length === n, `${p.name}: ${of(p.account!, "game_opened").length} game_opened, expected ${n}`);
  }
  /** Give stray events time to arrive, then check none did. */
  async function quiet(before: number, msg: string) {
    await sleep(800);
    assert(events.length === before, `${msg}: ${JSON.stringify(events.slice(before))}`);
  }

  /** A test player on `device`. `app`: plays in the installed app (sends the installed-app header). */
  function player(name: string, device: DeviceName, { app = false } = {}): P {
    const token = randomBytes(16).toString("hex");
    const headers = (withToken: boolean) => ({
      ...(withToken ? { "x-initle-token": token } : {}),
      "x-initle-platform": app ? "installed_app" : "web",
      "user-agent": DEVICES[device].ua,
    });
    const parse = (text: string) => {
      try {
        return JSON.parse(text);
      } catch {
        return {};
      }
    };
    const call = async (path: string, body?: object, withToken = true) => {
      const res = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...headers(withToken) }, body: JSON.stringify(body ?? {}) });
      const text = await res.text();
      seen.push(text);
      assert(res.ok, `${name} ${path} -> ${res.status} ${text}`);
      return parse(text);
    };
    const get = async (path: string) => {
      const res = await fetch(BASE + path, { headers: headers(true) });
      const text = await res.text();
      seen.push(text);
      assert(res.ok, `${name} GET ${path} -> ${res.status} ${text}`);
      return parse(text);
    };
    return { name, token, app, device, call, get, id: null, account: null };
  }

  /** Open the app as `p` (GET /api/me) and learn p's account id from the one event it sends. */
  async function open(p: P) {
    const before = events.length;
    p.id = (await p.get("/api/me")).id;
    await until(() => events.length > before, `no game_opened for ${p.name}`);
    await sleep(300);
    const sent = events.slice(before);
    assert(sent.length === 1 && sent[0].event === "game_opened", `${p.name}'s open sent ${JSON.stringify(sent)}`);
    const id = sent[0].properties?.distinct_id;
    assert(!p.account || p.account === id, `${p.name}'s account id changed: ${p.account} -> ${id}`);
    p.account = id;
    assert(V7.test(p.account!), `${p.name}'s distinct_id isn't a UUIDv7: ${p.account}`);
    assert(p.account !== p.id, `${p.name}'s distinct_id is the friend code`);
  }

  /** Opens a socket and joins `code`; resolves once seated. `view()` is the latest view. */
  async function seat(p: P, code: string) {
    const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${code}`);
    let view: any = null;
    ws.addEventListener("message", (e) => {
      seen.push(String(e.data));
      const m = JSON.parse(String(e.data));
      if (m.type === "view") view = m.view;
    });
    await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
    ws.send(JSON.stringify({ type: "join", token: p.token, name: p.name, avatar: "🦊" }));
    for (let i = 0; i < 100 && !view?.me; i++) await sleep(50);
    assert(view?.me, `${p.name} couldn't join ${code}`);
    return { view: () => view, send: (m: object) => ws.send(JSON.stringify(m)), close: () => ws.close() };
  }

  const { day } = await (await fetch(`${BASE}/api/daily`)).json();

  // 1. No token: nothing is sent and no player is made.
  const guest = player("Guest", "iphoneSafari");
  let before = events.length;
  const noToken = await fetch(`${BASE}/api/me`);
  assert(noToken.status === 401, `GET /api/me without a token: ${noToken.status}`);
  await guest.call("/api/daily/guess", { day, guess: "qqq zzz" }, false);
  const solo = await guest.call("/api/solo/next", { packs: ["idioms"], exclude: [] }, false);
  await guest.call("/api/solo/guess", { id: solo.id, guess: "qqq zzz" }, false);
  await quiet(before, "events sent without a token");

  // 2. A brand-new visitor whose first request is a Daily guess (it makes their player): no event. Opening the app
  // is the event, every time (no de-duplication).
  before = events.length;
  let res = await guest.call("/api/daily/guess", { day, guess: "qqq zzz" });
  while (!res.done) res = await guest.call("/api/daily/guess", { day, guess: `qqq zzz ${res.stage}`, progress: res.progress });
  await quiet(before, "Daily guesses sent events");
  await open(guest);
  await open(guest);
  await open(guest);
  await expectOpened(guest, 3);
  assert(/^[A-Z0-9]{6,7}$/.test(guest.id!), "new visitor has no friend code");

  // 3. A player in the installed app: Solo, the profile and the Daily send nothing; each open sends one game_opened.
  const ada = player("Ada", "androidChrome", { app: true });
  ada.id = (await ada.call("/api/me", { name: ada.name, avatar: "🦊" })).id;
  before = events.length;
  const adaSolo = await ada.call("/api/solo/next", { packs: ["idioms"], exclude: [] });
  const sr = await ada.call("/api/solo/guess", { id: adaSolo.id, guess: "qqq zzz" });
  await ada.call("/api/solo/guess", { id: adaSolo.id, guess: "", reveal: true, progress: sr.progress });
  await ada.call("/api/daily/guess", { day, guess: "qqq zzz" });
  await ada.get("/api/friends");
  await ada.get("/api/account");
  await quiet(before, "a POST /api/me, Solo, Daily or friends request sent events");
  await open(ada);
  await expectOpened(ada, 1);
  assert(of(ada.id!).length === 0, "events keyed by Ada's friend code");

  // 4. Rooms send nothing: joining, a reconnect, guesses.
  const [bo, cy] = [player("Bo", "macChrome"), player("Cy", "windowsEdge")];
  await open(bo);
  await open(cy);
  const { code } = await bo.call("/api/rooms", {}, false);
  before = events.length;
  const boS = await seat(bo, code);
  let cyS = await seat(cy, code);
  cyS.close();
  cyS = await seat(cy, code);
  // Rooms never create players (#72): a token without one (its GET /api/me hasn't made it: over the new-player limit,
  // maintenance, or too slow) sits as a guest: no player row, no friend code.
  const eve = player("Eve", "macChrome");
  const players = () => d1("SELECT COUNT(*) AS n FROM players")[0].n;
  const rowsBefore = players();
  const eveS = await seat(eve, code);
  const eveSeat = eveS.view().players.find((x: any) => x.id === eveS.view().me);
  assert(eveSeat?.name === "Eve" && eveSeat.friendId === null, "Eve's guest seat " + JSON.stringify(eveSeat));
  assert(players() === rowsBefore, "a room join made a player");
  eveS.close();
  boS.send({ type: "settings", mode: "classic", rounds: 1, crack: true, fake: false });
  await sleep(300);
  boS.send({ type: "start" });
  for (let i = 0; i < 200 && boS.view()?.phase !== "play"; i++) await sleep(50);
  assert(boS.view()?.phase === "play", "the round didn't start: " + boS.view()?.phase);
  boS.send({ type: "guess", text: "qqq zzz" });
  cyS.send({ type: "guess", text: "qqq zzz" });
  await quiet(before, "room actions sent events");
  for (const s of [boS, cyS]) s.close();

  const all = [guest, ada, bo, cy];
  // Every event: game_opened with the account id and the common properties, person profiles off, no IP or geo,
  // nothing else; never names or tokens.
  for (const p of all) {
    for (const e of of(p.account!)) {
      const q = e.properties;
      assert(e.event === "game_opened", "unexpected event " + JSON.stringify(e));
      const want = DEVICES[p.device].want;
      assert(
        q.is_signed_in === false && q.is_installed_app === p.app && q.$os === want.$os && q.$browser === want.$browser && q.$device_type === want.$device_type,
        `${p.name}'s common properties (expected ${JSON.stringify(want)}) ` + JSON.stringify(e),
      );
      assert(q.$process_person_profile === false, "event properties " + JSON.stringify(e));
      assert(q.$ip === null && q.$geoip_disable === true, "event keeps IP/geo " + JSON.stringify(e));
      const keys = Object.keys(q).sort().join(",");
      assert(keys === "$browser,$device_type,$geoip_disable,$ip,$os,$process_person_profile,distinct_id,is_installed_app,is_signed_in", "unexpected properties " + keys);
      const raw = JSON.stringify(e);
      assert(typeof e.timestamp === "string" && !raw.includes(p.token) && !raw.includes(p.name) && !raw.includes("Mozilla"), "event leaks identity or the User-Agent " + raw);
    }
  }
  assert(events.every((e) => e.event === "game_opened"), "an event other than game_opened: " + JSON.stringify(events.filter((e) => e.event !== "game_opened")));

  // 5. Account ids are private: never in an API response or a room view.
  const accounts = all.map((p) => p.account!);
  assert(new Set(accounts).size === accounts.length, "two players share an account id");
  const leaked = accounts.filter((a) => seen.some((t) => t.includes(a)));
  assert(leaked.length === 0, `account ids in API responses or room messages: ${leaked}`);
  assert(!seen.some((t) => /"account_?id"/i.test(t)), "an account_id field reached the browser");

  // 6. In the database: every player has a unique UUIDv7 account id, and the events' ids are those players'.
  const rows = d1("SELECT friend_code AS id, account_id FROM players");
  assert(rows.length > 0 && rows.every((r) => V7.test(r.account_id ?? "")), "players without a valid account_id: " + JSON.stringify(rows.filter((r) => !V7.test(r.account_id ?? ""))));
  assert(new Set(rows.map((r) => r.account_id)).size === rows.length, "duplicate account_id in players");
  for (const p of all) assert(rows.some((r) => r.id === p.id && r.account_id === p.account), `${p.name}'s events aren't keyed by their player's account_id`);

  assert(!events.some((e) => e.event === "BAD_REQUEST"), "the stand-in got a malformed capture");
  console.log(`${events.length} events`);
});

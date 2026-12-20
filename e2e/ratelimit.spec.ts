// Rate limits (#20; src/limits.ts): per account, never shared by players on one IP; per IP only for new accounts.
// Requests carry an explicit client IP, as Cloudflare's edge sets it (wrangler dev passes the header through, see
// fixtures.ts); fresh ones per run, so other tests can't have spent their budgets.
import { assert, fetch, newToken, test, WebSocket } from "./fixtures";

const WRITE = 20, PLAY = 60, NEW_ACCOUNTS = 300; // wrangler.jsonc ratelimits (WRITE_LIMITER, PLAY_LIMITER, IP_LIMITER)
const rnd = () => Math.floor(Math.random() * 250) + 1;

function client(baseURL: string) {
  const req = (path: string, { t, ip, method = "POST", body }: { t?: string; ip: string; method?: string; body?: object }) =>
    fetch(baseURL + path, {
      method,
      headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(t ? { "x-initle-token": t } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const me = async (t: string, ip: string) => {
    const r = await req("/api/me", { t, ip, method: "GET" });
    assert(r.status === 200, `GET /api/me for a new token -> ${r.status} ${r.status === 200 ? "" : await r.text()}`);
    return r.json();
  };
  return { req, me };
}

test("two players behind one IP (carrier NAT) each have a budget of their own, per action", async ({ baseURL }) => {
  const { req, me } = client(baseURL!);
  const shared = `203.0.113.${rnd()}`;
  const [ann, bob] = [newToken(), newToken()];
  assert((await me(ann, shared)) && (await me(bob, shared)), "players on a shared IP");
  const send = async (path: string, t: string, body: object) => (await req(path, { t, ip: shared, body })).status;
  /**
   * Ann's requests until her first 429: never before `budget` (all `okStatus`), and by 2 × budget + 1 at the latest.
   * The limiter counts in fixed minute windows, so a run that crosses into the next minute gets a fresh budget once.
   */
  const spendAnn = async (budget: number, path: string, body: object, okStatus: number) => {
    const s: number[] = [];
    while (s.length <= 2 * budget && s.at(-1) !== 429) s.push(await send(path, ann, body));
    assert(s.at(-1) === 429 && s.length > budget && s.slice(0, -1).every((x) => x === okStatus), `Ann's ${path}: ${s.join(",")}`);
  };
  // Friend requests (bad code: a 400, still counted).
  await spendAnn(WRITE, "/api/friends", { code: "x" }, 400);
  assert((await send("/api/friends", bob, { code: "x" })) === 400, "Bob shared Ann's friend budget");
  // Daily guesses.
  const { day } = await (await req("/api/daily", { t: ann, ip: shared, method: "GET" })).json();
  await spendAnn(PLAY, "/api/daily/guess", { day, guess: "qqq zzz" }, 200);
  assert((await send("/api/daily/guess", bob, { day, guess: "qqq zzz" })) === 200, "Bob shared Ann's Daily budget");
});

test("new accounts per IP: capped, then guests without a player", async ({ baseURL }) => {
  // A backstop sized for NAT: random tokens stop making players after the cap. Over it, a new token is a guest
  // without a player: GET /api/me answers null (quietly) and nothing is created.
  const { req, me } = client(baseURL!);
  const ip = `198.51.100.${rnd()}`;
  let made = 0;
  let capped: string | null = null;
  for (let i = 0; i <= 2 * NEW_ACCOUNTS && !capped; i++) {
    const t = newToken();
    if (await me(t, ip)) made++;
    else capped = t;
  }
  // At least the cap (a run crossing into the next minute gets one more window), never past two windows.
  assert(capped && made >= NEW_ACCOUNTS && made <= 2 * NEW_ACCOUNTS, `new players from one IP should be capped at ${NEW_ACCOUNTS} a minute (made ${made})`);
  assert((await me(capped, ip)) === null, "a capped token got a player");
  const board = await (await req("/api/leaderboard", { t: capped, ip, method: "GET" })).json();
  assert(board.me === null, "a capped token has no player on the leaderboard");
  const posted = await req("/api/me", { t: newToken(), ip, body: { name: "Spam", avatar: "🦊" } });
  assert(posted.status === 429, `POST /api/me over the cap -> ${posted.status}`);
  // Another IP still gets players.
  assert(await me(newToken(), `198.18.0.${rnd()}`), "another IP was capped");
});

test("room sockets: a per-connection message limit (30 per 10 s), one error, the rest dropped", async ({ baseURL }) => {
  const { req } = client(baseURL!);
  const host = newToken(), hostIp = `203.0.113.${rnd()}`;
  const room = await (await req("/api/rooms", { t: host, ip: hostIp })).json();
  assert(room.code, `room ${JSON.stringify(room)}`);
  const ws = new WebSocket(`${baseURL!.replace(/^http/, "ws")}/parties/room/${room.code}`);
  const got: any[] = [];
  ws.addEventListener("message", (e) => got.push(JSON.parse(e.data)));
  await new Promise((ok, no) => (ws.addEventListener("open", ok), ws.addEventListener("error", no)));
  for (let i = 0; i < 40; i++) ws.send(JSON.stringify({ type: "ping", t: i }));
  await new Promise((r) => setTimeout(r, 1500));
  ws.close();
  const pongs = got.filter((m) => m.type === "pong").length;
  const limited = got.filter((m) => m.type === "error" && m.code === "RATE_LIMITED").length;
  assert(pongs === 30 && limited === 1, `socket flood: ${pongs} pongs, ${limited} limit errors`);
});

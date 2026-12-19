// Rate limits (#20; src/limits.ts): per account, never shared by players on one IP; per IP only for new accounts.
// Requests carry an explicit client IP, as Cloudflare's edge sets it (wrangler dev passes the header through, see
// e2e/client.mjs); fresh ones per run, so earlier runs or other suites can't have spent their budgets.
// Usage: node scripts/ratelimit.mjs [http://localhost:8787]
const BASE = process.argv[2] ?? "http://localhost:8787";
const WRITE = 20, PLAY = 60, NEW_ACCOUNTS = 300; // wrangler.jsonc ratelimits (WRITE_LIMITER, PLAY_LIMITER, IP_LIMITER)
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
};
const rnd = () => Math.floor(Math.random() * 250) + 1;
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const req = (path, { t, ip, method = "POST", body } = {}) =>
  fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(t ? { "x-initle-token": t } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const me = async (t, ip) => {
  const r = await req("/api/me", { t, ip, method: "GET" });
  assert(r.status === 200, `GET /api/me for a new token -> ${r.status} ${r.status === 200 ? "" : await r.text()}`);
  return r.json();
};

// 1. Two players behind one IP (carrier NAT): each has a budget of their own, per action.
const shared = `203.0.113.${rnd()}`;
const [ann, bob] = [token(), token()];
assert((await me(ann, shared)) && (await me(bob, shared)), "players on a shared IP");
const send = async (path, t, body) => (await req(path, { t, ip: shared, body })).status;
/**
 * Ann's requests until her first 429: never before `budget` (all `okStatus`), and by 2 × budget + 1 at the latest.
 * The limiter counts in fixed minute windows, so a run that crosses into the next minute gets a fresh budget once.
 */
const spendAnn = async (budget, path, body, okStatus) => {
  const s = [];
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
console.log(`two players on one IP: ${WRITE} friend requests and ${PLAY} guesses each`);

// 2. New accounts per IP (a backstop sized for NAT): random tokens stop making players after the cap.
// Over it, a new token is a guest without a player: GET /api/me answers null (quietly) and nothing is created.
const ip = `198.51.100.${rnd()}`;
let made = 0;
let capped = null;
for (let i = 0; i <= 2 * NEW_ACCOUNTS && !capped; i++) {
  const t = token();
  if (await me(t, ip)) made++;
  else capped = t;
}
// At least the cap (a run crossing into the next minute gets one more window), never past two windows.
assert(capped && made >= NEW_ACCOUNTS && made <= 2 * NEW_ACCOUNTS, `new players from one IP should be capped at ${NEW_ACCOUNTS} a minute (made ${made})`);
assert((await me(capped, ip)) === null, "a capped token got a player");
const board = await (await req("/api/leaderboard", { t: capped, ip, method: "GET" })).json();
assert(board.me === null, "a capped token has no player on the leaderboard");
const posted = await req("/api/me", { t: token(), ip, body: { name: "Spam", avatar: "🦊" } });
assert(posted.status === 429, `POST /api/me over the cap -> ${posted.status}`);
// Another IP still gets players.
assert(await me(token(), `198.18.0.${rnd()}`), "another IP was capped");
console.log("new players capped at", made);

// 3. Room sockets: a per-connection message limit (30 per 10 s), one error, the rest dropped.
const host = token(), hostIp = `203.0.113.${rnd()}`;
const room = await (await req("/api/rooms", { t: host, ip: hostIp })).json();
assert(room.code, `room ${JSON.stringify(room)}`);
const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/parties/room/${room.code}`);
const got = [];
ws.addEventListener("message", (e) => got.push(JSON.parse(e.data)));
await new Promise((ok, no) => (ws.addEventListener("open", ok), ws.addEventListener("error", no)));
for (let i = 0; i < 40; i++) ws.send(JSON.stringify({ type: "ping", t: i }));
await new Promise((r) => setTimeout(r, 1500));
ws.close();
const pongs = got.filter((m) => m.type === "pong").length;
const limited = got.filter((m) => m.type === "error" && m.code === "RATE_LIMITED").length;
assert(pongs === 30 && limited === 1, `socket flood: ${pongs} pongs, ${limited} limit errors`);
console.log("room socket limited after", pongs, "messages");
console.log("RATELIMIT OK");

// Hammers POST /api/friends until the per-IP limiter answers 429. Run LAST: it spends the IP's friend budget for a minute,
// which would make the other suites' friend requests fail. Usage: node scripts/ratelimit.mjs [http://localhost:8787]
const BASE = process.argv[2] ?? "http://localhost:8787";
let limitedAt = -1;
for (let i = 0; i < 40; i++) {
  const r = await fetch(BASE + "/api/friends", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (r.status === 429) {
    limitedAt = i;
    break;
  }
}
if (limitedAt <= 0) throw new Error("ASSERT: rate limiter should kick in on POST /api/friends");
console.log("rate limited after", limitedAt, "requests");

// New players (#44): random tokens from one IP stop creating player rows after the per-IP cap (20 a minute).
// Over it, a new token is a guest without a player: GET /api/me answers null (quietly) and nothing is created.
// Requests carry an explicit client IP, as Cloudflare's edge sets it (wrangler dev passes the header through,
// see e2e/client.mjs); a fresh one per run, so earlier runs or suites can't have spent its budget.
const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const headers = (t) => ({ "content-type": "application/json", "x-initle-token": t, "cf-connecting-ip": ip });
const me = async (t) => {
  const r = await fetch(BASE + "/api/me", { headers: headers(t) });
  if (r.status !== 200) throw new Error(`ASSERT: GET /api/me for a new token -> ${r.status}`);
  return r.json();
};
let made = 0;
let capped = null;
for (let i = 0; i < 40 && !capped; i++) {
  const t = token();
  if (await me(t)) made++;
  else capped = t;
}
if (!capped || made !== 20) throw new Error(`ASSERT: new players from one IP should be capped at 20 (made ${made})`);
if ((await me(capped)) !== null) throw new Error("ASSERT: a capped token got a player");
const board = await (await fetch(BASE + "/api/leaderboard", { headers: headers(capped) })).json();
if (board.me !== null) throw new Error("ASSERT: a capped token has no player on the leaderboard");
const posted = await fetch(BASE + "/api/me", { method: "POST", headers: headers(token()), body: JSON.stringify({ name: "Spam", avatar: "🦊" }) });
if (posted.status !== 429) throw new Error(`ASSERT: POST /api/me over the cap -> ${posted.status}`);
// Another IP still gets players.
if (!(await (await fetch(BASE + "/api/me", { headers: { ...headers(token()), "cf-connecting-ip": "198.51.100.9" } })).json())) throw new Error("ASSERT: another IP was capped");
console.log("new players capped at", made);
console.log("RATELIMIT OK");

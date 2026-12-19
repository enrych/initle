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

// New players (#44): random tokens from one IP stop creating player rows after the per-IP cap.
// Over it, a new token is a guest without a player (401) and stays one: nothing was created for it.
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const me = (t) => fetch(BASE + "/api/me", { headers: { "x-initle-token": t } });
let capped = null;
for (let i = 0; i < 40 && !capped; i++) {
  const t = token();
  const r = await me(t);
  if (r.status === 401) capped = t;
  else if (r.status !== 200) throw new Error(`ASSERT: GET /api/me for a new token -> ${r.status}`);
}
if (!capped) throw new Error("ASSERT: new players from one IP should be capped");
if (!/Too many new players/.test((await (await me(capped)).json()).error)) throw new Error("ASSERT: capped token's error");
const board = await (await fetch(BASE + "/api/leaderboard", { headers: { "x-initle-token": capped } })).json();
if (board.me !== null) throw new Error("ASSERT: a capped token has no player on the leaderboard");
const posted = await fetch(BASE + "/api/me", { method: "POST", headers: { "content-type": "application/json", "x-initle-token": token() }, body: JSON.stringify({ name: "Spam", avatar: "🦊" }) });
if (posted.status !== 429) throw new Error(`ASSERT: POST /api/me over the cap -> ${posted.status}`);
console.log("new players capped");
console.log("RATELIMIT OK");

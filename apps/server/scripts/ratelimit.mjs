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
console.log("RATELIMIT OK");

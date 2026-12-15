// A Worker without PROGRESS_SECRET fails closed (#19): Daily/Solo guesses answer 503 with a clear message.
// Usage: node e2e/nosecret.mjs http://localhost:8790   (a Worker started without --var PROGRESS_SECRET)
const BASE = process.argv[2] ?? "http://localhost:8790";
const fail = (msg) => {
  console.error(`NOSECRET E2E FAILED: ${msg}`);
  process.exit(1);
};

const post = async (path, body) => {
  const res = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

const { day } = await (await fetch(`${BASE}/api/daily`)).json();
if (!day) fail("the Daily puzzle itself should still load");
const daily = await post("/api/daily/guess", { day, guess: "qqq zzz" });
if (daily.status !== 503 || !/Daily is unavailable/.test(daily.body.error)) fail("daily guess " + JSON.stringify(daily));
const next = await post("/api/solo/next", { packs: ["idioms"], exclude: [] });
if (next.status !== 200) fail("solo next " + JSON.stringify(next));
for (const [path, body] of [
  ["/api/solo/guess", { id: next.body.id, guess: "qqq zzz" }],
  ["/api/solo/giveup", { id: next.body.id }],
]) {
  const r = await post(path, body);
  if (r.status !== 503 || !/Solo is unavailable/.test(r.body.error)) fail(`${path} ${JSON.stringify(r)}`);
}
console.log("NOSECRET OK");

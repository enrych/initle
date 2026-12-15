// Rate limits: per player, not per IP. Run LAST: it spends this IP's budgets for a minute, which would make the other
// suites' requests fail. Usage: node scripts/ratelimit.mjs [http://localhost:8787]
const BASE = process.argv[2] ?? "http://localhost:8787";
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const post = (path, token, body = {}) =>
  fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-initle-token": token } : {}) }, body: JSON.stringify(body) }).then((r) => r.status);
function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT: " + msg);
}
/** How many requests `send(i)` gets through before a 429 (-1: never within `max`). */
async function budget(send, max) {
  for (let i = 0; i < max; i++) if ((await send(i)) === 429) return i;
  return -1;
}

// Anonymous (no token): limited per IP, as before.
const anon = await budget(() => post("/api/friends"), 40);
assert(anon > 0, `anonymous friend adds should hit a per-IP limit (got ${anon})`);
console.log("anonymous: limited after", anon);

// Two registered players on the same IP each get their own budget.
const [ada, bob] = [randomToken(), randomToken()];
for (const [token, name] of [[ada, "Ada"], [bob, "Bob"]]) assert((await post("/api/me", token, { name, avatar: "🦊" })) === 200, `register ${name}`);
const adaGuesses = await budget(() => post("/api/solo/guess", ada), 80);
assert(adaGuesses >= 50, `one player keeps the full guess budget (got ${adaGuesses})`);
assert((await post("/api/solo/guess", ada)) === 429, "Ada stays limited");
assert((await post("/api/solo/guess", bob)) === 400, "Bob on the same IP still has his own guess budget");
console.log("players: Ada limited after", adaGuesses, "guesses, Bob unaffected");

// Made-up tokens don't buy fresh budgets: they get past the spent anonymous key, but share one per-IP cap.
const made = await budget(() => post("/api/friends", randomToken()), 450);
assert(made > 0 && made <= 200, `made-up tokens should hit the shared per-IP cap (got ${made})`);
assert((await post("/api/friends", randomToken())) === 429, "another made-up token is still capped");
console.log("made-up tokens: capped after", made);

// Registered players don't share that cap: a full IP doesn't lock them out, even before the server has seen their token.
assert((await post("/api/friends", bob)) === 400, "Bob can still add friends while the IP is capped");
const cy = randomToken();
assert((await post("/api/me", cy, { name: "Cy", avatar: "🦊" })) === 200, "register Cy");
assert((await post("/api/friends", cy)) === 400, "Cy (token not cached yet) can add friends while the IP is capped");

// Signing up fresh players (each with its own budgets) is capped per IP; existing players can still save their profile.
const signups = await budget((i) => post("/api/me", randomToken(), { name: `Bot${i}`, avatar: "🦊" }), 60);
assert(signups >= 0 && signups <= 20, `new players should be capped per IP (got ${signups})`);
assert((await post("/api/me", ada, { name: "Ada", avatar: "🦊" })) === 200, "Ada can still update her profile");
console.log("sign-ups: capped after", signups);
console.log("RATELIMIT OK");

// Route inventory: sends the same requests to two running Workers (say main and a branch, each with fresh local
// state and the same PROGRESS_SECRET) and reports every difference in status, headers or JSON body.
// Every API path x method x with/without token, the valid and invalid bodies of each write, 401/404/429 paths,
// /parties/* and the static-assets fallthrough. Usage: node scripts/routes-diff.mjs http://localhost:A http://localhost:B
const [A, B] = process.argv.slice(2);
if (!A || !B) throw new Error("usage: routes-diff.mjs <base A> <base B>");

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const T1 = hex(16), T2 = hex(16), T3 = hex(16);
let ipCount = 0;
const run = Math.floor(Math.random() * 250);
const freshIp = () => `10.${run}.${Math.floor(++ipCount / 250)}.${(ipCount % 250) + 1}`;

/** Per-server state learned along the way (friend codes, room codes, invite ids differ between the two). */
const state = { [A]: {}, [B]: {} };

async function send(base, r) {
  const s = state[base];
  const path = typeof r.path === "function" ? r.path(s) : r.path;
  const body = typeof r.body === "function" ? r.body(s) : r.body;
  const headers = { "cf-connecting-ip": r.ip ?? freshIp(), ...(r.token ? { "x-initle-token": r.token } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) };
  const res = await fetch(base + path, { method: r.method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), redirect: "manual" });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  if (r.learn && json !== undefined) r.learn(s, json);
  const host = new URL(base).host;
  const hdrs = [...res.headers].filter(([k]) => !["date", "content-length", "transfer-encoding", "connection", "keep-alive"].includes(k)).map(([k, v]) => {
    v = v.replaceAll(host, "HOST");
    if (k === "set-cookie") v = v.replace(/^([^=]+)=[^;]*/, "$1=*");
    return `${k}: ${v}`;
  });
  return { status: res.status, headers: hdrs.sort(), body: json === undefined ? text.replaceAll(host, "HOST") : normalize(json, r.shape) };
}

/** Exact JSON, but random values (codes, ids, tokens, timestamps) replaced by their kind; `shape`: every value by its type. */
function normalize(v, shape, key) {
  if (Array.isArray(v)) return v.map((x) => normalize(x, shape));
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, normalize(v[k], shape, k)]));
  if (key === "error") return v;
  // Players made on first use get a random name and avatar.
  if ((key === "name" || key === "avatar") && !(key === "name" && ["Ana", "Ana2", "Ben"].includes(v))) return `<${key}>`;
  if (shape) return typeof v;
  if (typeof v === "number" && v > 1e12) return "<time>";
  if (typeof v !== "string") return v;
  if (/^[0-9a-f]{16,}$/.test(v)) return "<hex>";
  if (/^[A-Z0-9]{6,7}$/.test(v) && /\d|^[A-Z]{6}$/.test(v)) return "<code>";
  if (/^[A-Za-z0-9_.-]{30,}$/.test(v)) return "<token>";
  if (/^https?:/.test(v)) return v.replace(/(state|redirect_uri)=[^&]*/g, "$1=*").replace(/localhost:\d+/g, "HOST");
  return v;
}

const reqs = [];
const add = (r) => reqs.push(r);

// Players: T1 and T2 named, T3 left to be made on first use.
add({ method: "POST", path: "/api/me", token: T1, body: { name: "Ana", avatar: "🦊" }, learn: (s, j) => (s.me1 = j.id) });
add({ method: "POST", path: "/api/me", token: T2, body: { name: "Ben", avatar: "🐼" }, learn: (s, j) => (s.me2 = j.id) });
add({ method: "POST", path: "/api/friends", token: T1, body: (s) => ({ code: s.me2 }) });
add({ method: "POST", path: "/api/friends", token: T2, body: (s) => ({ code: s.me1 }) });

// Every path x method x token / no token, with an empty JSON body on the writes.
const PATHS = [
  "/api/rooms", "/api/rooms/ABCDEF", "/api/rooms/abcdef", "/api/rooms/ABC", "/api/rooms/%41BCDEF", "/api/rooms/ABCDEF/invites", "/api/rooms/bad/invites", "/api/rooms/%41BCDE/invites",
  "/api/packs", "/api/daily", "/api/daily?day=1", "/api/daily?day=x", "/api/daily?day=99999", "/api/daily/", "/api/daily/guess",
  "/api/solo/next", "/api/solo/guess", "/api/solo/giveup", "/api/solo",
  "/api/me", "/api/me/", "/api/players/ABCDEF", "/api/players/abcdef", "/api/players/ABC", "/api/players/%41BCDEF",
  "/api/friends", "/api/friends?day=1", "/api/friends/ABCDEF", "/api/friends/abc", "/api/leaderboard", "/api/leaderboard?day=1",
  "/api/push", "/api/push/", "/api/push/key", "/api/pushx", "/api/push/a/b",
  "/api/invites", "/api/invitesx", "/api/invites/0123456789abcdef0123/accept", "/api/invites/0123456789abcdef0123/decline", "/api/invites/bad/accept", "/api/invites/%30123/accept", "/api/invites/x/y",
  "/api/auth", "/api/auth/", "/api/auth/x", "/api/auth/google", "/api/auth/google/", "/api/auth/google/x", "/api/auth/googlex", "/api/auth/google/start", "/api/auth/google/callback", "/api/auth/signout",
  "/api/account", "/api/account/", "/api/health", "/api/health?x=1", "/api/nope", "/api/", "/api",
  "/parties/hub/x", "/parties/room/bad", "/parties", "/", "/index.html", "/friends", "/missing.png",
];
for (const path of PATHS)
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    for (const token of [undefined, T3]) {
      // Room creation and Google start are random; their bodies are checked by shape.
      const shape = /^\/api\/(rooms|solo\/next|auth\/google\/start)$/.test(path);
      add({ method, path, token, body: ["GET", "HEAD"].includes(method) ? undefined : "{}", shape });
    }

// Bodies, valid and not.
const today = { day: 0 };
add({ method: "GET", path: "/api/health", learn: (_, j) => (today.day = j.day) });
const bodies = [
  ["/api/rooms", T1, { invite: "x" }],
  ["/api/rooms", T1, { invite: ["ZZZZZZ"] }],
  ["/api/rooms", undefined, { invite: [] }],
  ["/api/rooms", T1, "not json"],
  ["/api/daily/guess", undefined, () => ({ day: today.day, guess: "nope" })],
  ["/api/daily/guess", undefined, () => ({ day: today.day + 5, guess: "nope" })],
  ["/api/daily/guess", undefined, () => ({ day: 3, guess: "nope" })],
  ["/api/daily/guess", undefined, { guess: 1 }],
  ["/api/daily/guess", T1, () => ({ day: today.day, guess: "nope" })],
  ["/api/daily/guess", T1, () => ({ day: today.day, guess: "nope", made: 0 })],
  ["/api/daily/guess", T1, () => ({ day: today.day, guess: "nope", made: 1 })],
  ["/api/solo/next", undefined, { packs: [] }],
  ["/api/solo/next", undefined, { packs: ["nope"] }],
  ["/api/solo/guess", undefined, { id: "idioms-1", guess: "a" }],
  ["/api/solo/guess", undefined, { id: "idioms-1", guess: "" }],
  ["/api/solo/guess", undefined, { id: "idioms-1", reveal: true }],
  ["/api/solo/guess", undefined, { id: "nope-1", guess: "a" }],
  ["/api/solo/guess", undefined, { id: "x" }],
  ["/api/solo/giveup", undefined, { id: "idioms-1" }],
  ["/api/solo/giveup", undefined, { id: "nope-1" }],
  ["/api/solo/giveup", undefined, { id: 5 }],
  ["/api/me", T1, { name: "", avatar: "🦊" }],
  ["/api/me", T1, { name: "Ana2", avatar: "🦊", hidden: true }],
  ["/api/me", T1, { name: 1 }],
  ["/api/friends", T1, { code: "bad" }],
  ["/api/friends", T1, { code: "ZZZZZZ" }],
  ["/api/friends", T1, (s) => ({ code: s.me1 })],
  ["/api/push", T1, { endpoint: "nope" }],
  ["/api/auth/signout", T1, {}],
  ["/api/auth/google/start", T1, {}],
  ["/api/invites/0123456789abcdef0123/accept", T1, {}],
];
for (const [path, token, body] of bodies) add({ method: "POST", path, token, body, shape: path === "/api/solo/next" || path === "/api/rooms" });
add({ method: "DELETE", path: "/api/push", token: T1, body: { endpoint: 5 } });
add({ method: "DELETE", path: "/api/push", token: T1, body: { endpoint: "https://x.example/1" } });
add({ method: "DELETE", path: (s) => `/api/friends/${s.me2}`, token: T1 });
add({ method: "POST", path: "/api/friends", token: T1, body: (s) => ({ code: s.me2 }) });
add({ method: "GET", path: (s) => `/api/players/${s.me1}`, token: T1 });
add({ method: "GET", path: "/api/friends", token: T1 });
add({ method: "GET", path: "/api/me", token: T1 });
add({ method: "GET", path: "/api/account", token: T1 });
add({ method: "GET", path: "/api/leaderboard", token: T1 });
add({ method: "GET", path: "/api/daily", token: T1 });
add({ method: "GET", path: "/api/auth/google/callback?state=x&code=y" });

// Invites: a room with T2 invited, then T2 lists and answers it; invites to a real room.
add({ method: "POST", path: "/api/rooms", token: T1, body: (s) => ({ invite: [s.me2] }), shape: true, learn: (s, j) => (s.room = j.code) });
add({ method: "GET", path: "/api/invites", token: T2, shape: true, learn: (s, j) => (s.invite = j.invites?.[0]?.id) });
add({ method: "POST", path: (s) => `/api/invites/${s.invite}/decline`, token: T2, shape: true });
add({ method: "POST", path: (s) => `/api/rooms/${s.room}/invites`, token: T1, body: (s) => ({ friends: [s.me2] }) });
add({ method: "POST", path: (s) => `/api/rooms/${s.room}/invites`, token: T1, body: { friends: "x" } });
add({ method: "GET", path: (s) => `/api/rooms/${s.room}`, shape: true });

// 429s: one IP over each per-IP limit (statuses compared request by request), and the new-player cap.
for (const [path, n, body] of [["/api/rooms", 23, {}], ["/api/friends", 23, {}], ["/api/auth/google/start", 23, {}], ["/api/daily/guess", 63, { guess: 1 }], ["/api/solo/next", 63, { packs: [] }]]) {
  const ip = freshIp();
  for (let i = 0; i < n; i++) add({ method: "POST", path, ip, token: path === "/api/rooms" ? undefined : T1, body, shape: true });
}
const capIp = freshIp();
for (let i = 0; i < 22; i++) add({ method: "GET", path: "/api/friends", ip: capIp, token: hex(16) });
add({ method: "POST", path: "/api/me", ip: capIp, token: hex(16), body: { name: "Spam", avatar: "🦊" } });
add({ method: "GET", path: "/api/me", ip: capIp, token: hex(16) });
add({ method: "POST", path: "/api/auth/google/start", ip: capIp, token: hex(16), body: {} });

let diffs = 0;
const counts = {};
for (const r of reqs) {
  const [a, b] = [await send(A, r), await send(B, r)];
  counts[a.status] = (counts[a.status] ?? 0) + 1;
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) {
    diffs++;
    console.log(`DIFF ${r.method} ${typeof r.path === "function" ? r.path(state[A]) : r.path} token=${!!r.token}\n  A ${ja}\n  B ${jb}`);
  }
}
console.log(`${reqs.length} requests, statuses ${JSON.stringify(counts)}, ${diffs} differences`);
process.exit(diffs ? 1 : 0);
